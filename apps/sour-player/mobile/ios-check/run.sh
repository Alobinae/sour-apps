#!/bin/bash
# The iPhone simulator check, on a Mac (GitHub Actions: ios-check.yml in Alobinae/sour-apps). The apps have
# to be built for the simulator first (ios-check.yml does it): this one into $RUNNER_TEMP/dd; for "upgrade"
# also the app friends have now (0.16.2) into $RUNNER_TEMP/dd-old, with its web build in $RUNNER_TEMP/oldweb.
#   run.sh new       a fresh install of this app, an album saved for offline that plays with the music
#                    server cut off, a start with the music server cut off (the can't-reach screen opens
#                    Downloads, where the album plays), then Hermes Music gone
#   run.sh upgrade   the app friends have now; then Hermes Music serves this web build at /app/ (what
#                    Hermes 3.18 does); then this app installed over it, like SideStore does
# Either fails the run when a check of this code fails, or when a test stops with an error (a FAIL line in
# notes.txt says which); the old app's own steps are only noted.
set -x
VARIANT="${1:-new}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
SHOTS="$RUNNER_TEMP/shots"
mkdir -p "$SHOTS"
APP="$RUNNER_TEMP/dd/Build/Products/Release-iphonesimulator/App.app"
OLDAPP="$RUNNER_TEMP/dd-old/Build/Products/Release-iphonesimulator/App.app"
WEB="$ROOT/out/web"
OLDWEB="$RUNNER_TEMP/oldweb"

# a Tailscale-style IP (100.64.0.0/10, not a home network address) and name (with dots) for this Mac
sudo ifconfig lo0 alias 100.88.1.2 up
echo "100.88.1.2 hermes.sourcheck.ts.net" | sudo tee -a /etc/hosts
sudo dscacheutil -flushcache
sudo killall -HUP mDNSResponder || true

# the mock music server (long names, like real soundtracks), Hermes Music (says 0.17.1 is the newest
# iPhone build) with a web build at /app/, and a page that isn't Hermes Music
HERMES=""
start_hermes() {
    PORT=3060 WEB="$1" NEWEST=0.17.1 node "$HERE/fake-hermes.mjs" >> "$SHOTS/hermes.log" 2>&1 &
    HERMES=$!
    sleep 2
}
MOCK=""
start_mock() {
    rm -f "$SHOTS/music-server-down"
    PORT=4533 LONG=1 DOWN_FILE="$SHOTS/music-server-down" STREAM_LOG="$SHOTS/streams.log" \
        node "$HERE/mock-subsonic.cjs" >> "$SHOTS/mock.log" 2>&1 &
    MOCK=$!
}
start_mock
if [ "$VARIANT" = upgrade ]; then start_hermes "$OLDWEB"; else start_hermes "$WEB"; fi
PORT=3070 IMPOSTOR=1 node "$HERE/fake-hermes.mjs" > "$SHOTS/impostor.log" 2>&1 &
sleep 2
curl -s -m 5 http://hermes.sourcheck.ts.net:3060/api/status
echo
curl -s -m 5 http://hermes.sourcheck.ts.net:3060/api/iphone.ipa?info=1
echo
curl -s -m 5 -o /dev/null -w "app page by IP %{http_code}\n" http://100.88.1.2:3060/app/
curl -s -m 5 -o /dev/null -w "music server by name %{http_code}\n" "http://hermes.sourcheck.ts.net:4533/rest/ping.view?u=tester&p=lemon-test-1&v=1.16.1&c=check&f=json"

# the newest iPhone (base model, with the Dynamic Island) on the newest iOS, on-screen keyboard
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false
xcrun simctl list devices available -j > "$RUNNER_TEMP/devices.json"
UDID=$(python3 - "$RUNNER_TEMP/devices.json" <<'PY'
import json, re, sys
devices = json.load(open(sys.argv[1]))["devices"]
best = None
for runtime, items in devices.items():
    if ".iOS-" not in runtime:
        continue
    version = tuple(int(x) for x in re.findall(r"\d+", runtime.split(".iOS-")[1]))
    for d in items:
        m = re.fullmatch(r"iPhone (\d+)( Pro)?", d["name"])
        if not m:
            continue
        key = (version, int(m.group(1)), m.group(2) is None)
        if best is None or key > best[0]:
            best = (key, d["udid"], d["name"], runtime)
if best:
    print(best[1])
    print("simulator:", best[2], best[3], file=sys.stderr)
PY
)
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b

# XcodeGen makes the test project (Homebrew sometimes doesn't answer the first time)
for _ in 1 2 3; do
    command -v xcodegen > /dev/null && break
    brew install xcodegen || sleep 15
done
(cd "$HERE" && xcodegen generate) || { echo "no test project: XcodeGen didn't run"; exit 1; }

# run_test <test> [noted]: a test that stops with an error (an XCUITest error, not only a failed check) is a
# FAIL too, unless it's only noted
run_test() {
    TEST_RUNNER_SHOTS="$SHOTS" TEST_RUNNER_VARIANT="$VARIANT" xcodebuild test -project "$HERE/SourCheck.xcodeproj" \
        -scheme SourCheck -destination "id=$UDID" -only-testing:"SourCheckUITests/SourPhoneTests/$1" \
        -resultBundlePath "$RUNNER_TEMP/$1.xcresult" > "$SHOTS/$1.log" 2>&1
    local code=$?
    grep -E "SOURCHECK|error:|Test Case|\*\* TEST" "$SHOTS/$1.log" | tail -80
    echo "$1 finished with $code"
    if [ "$code" -ne 0 ] && [ "$2" != noted ]; then
        echo "[$VARIANT] FAIL $1 ended with an error (xcodebuild $code; $1.log has it)" >> "$SHOTS/notes.txt"
    fi
}

if [ "$VARIANT" = upgrade ]; then
    xcrun simctl install "$UDID" "$OLDAPP"
    run_test testOldApp noted
    # Hermes Music updates: its /app/ page is this web build now, in the old app
    kill "$HERMES"
    sleep 1
    start_hermes "$WEB"
    run_test testOldAppNewWeb
    # this app over the old one: same app, its data stays
    xcrun simctl install "$UDID" "$APP"
    run_test testUpgrade
    MUST=("OK  .*after the update: still signed in")
else
    xcrun simctl install "$UDID" "$APP"
    run_test testIphone
    # an album saved for offline; started again it's still there, and with the music server cut off (the
    # test puts $SHOTS/music-server-down) a saved song has to play: the copies are in the page's
    # CacheStorage, under capacitor://localhost
    run_test testSaveAlbum
    run_test testSavedAlbumOffline
    # the app started with the music server cut off (the test puts $SHOTS/music-server-down; the mock still
    # notes each song asked for): the can't-reach screen opens Downloads, and the saved album plays from there
    run_test testStartWithoutMusicServer
    rm -f "$SHOTS/music-server-down"
    cat "$SHOTS/streams.log" | sort | uniq -c
    # Hermes Music goes away: the app has to start anyway
    kill "$HERMES"
    run_test testOffline
    MUST=("OK  .*the app starts anyway"
        "OK  .*a saved song plays with the music server gone"
        "OK  .*Play your downloads opens Downloads without the music server"
        "OK  .*the saved album plays after a start without the music server")
fi

xcrun simctl spawn "$UDID" log show --last 40m --style compact --predicate 'process == "App"' > "$SHOTS/app-log.txt" 2>&1 || true
cat "$SHOTS/notes.txt"
if grep -q FAIL "$SHOTS/notes.txt"; then
    exit 1
fi
for line in "${MUST[@]}"; do
    if ! grep -q "$line" "$SHOTS/notes.txt"; then
        echo "missing from notes.txt: $line"
        exit 1
    fi
done
exit 0
