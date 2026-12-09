# Sour Player for Android and iPhone

Both phone apps are the web build of Sour Player inside a Capacitor shell, plus a small native part.

## Android

The native part is in `native/`: the media notification and lock screen controls, headset buttons, Android
Auto (the queue shows as Up next) and self-updates from the `mobile-v...` GitHub releases.

The Android project is generated on every build (`.github/workflows/sour-android.yml`):

1. `SOUR_MOBILE=1 pnpm run build:web` at the top of the repo
2. here: `npm install`, `npx cap add android`, `node setup-android.mjs`, `npx cap sync android`
3. `cd android && ./gradlew assembleRelease`

### Signing

Every version has to be signed with the same key, or Android refuses to install it over the old one.
The build reads it from two repository secrets:

- `SOUR_KEYSTORE`: the `.p12` key file, base64 encoded
- `SOUR_KEYSTORE_PASSWORD`: its password (the key alias is `sour`)

## iPhone

### How it works (0.17 on)

The .ipa carries its own Sour Player: the web build (`../out/web`, Capacitor's `webDir`) is inside the app
and runs from `capacitor://localhost`. It talks to Hermes Music and the music server over the network, like
the computer app does:

- Plain http to any address (home network, Tailscale IP, `*.ts.net` names) works from there: fetch/XHR,
  pictures, `<audio>` with Range requests, EventSource. The servers have to send CORS headers (Navidrome and
  Hermes Music do). Checked on 2026-12-08 on an iOS 18.5 simulator with Capacitor 7.4.3.
- `Info.plist` has only `NSAllowsArbitraryLoads`. Never add `NSAllowsLocalNetworking` next to it: iOS then
  ignores `NSAllowsArbitraryLoads` and blocks plain http to any name with a dot in it (Tailscale), which is
  what broke builds before 0.10.9.
- CapacitorHttp stays off: it would let requests past CORS, but it reads every answer whole (songs too).
- Links to other pages open in Safari (`allowNavigation` is no longer set).

First start: the welcome screen (`src/renderer/features/sour/mobile/ios-welcome.tsx`) asks for the Hermes
Music address. The native `setServer` checks that Hermes Music answers there (`/api/status`; it tries `:3340`
first when no port was typed, and turns down pages that aren't Hermes Music) and keeps the address in the
app's settings (`sourHermes`); the page keeps it too (the `hermes-video` store and the login vault). Then the
app starts and asks for the music server sign-in, with Navidrome's address (`:4533` on the same host) filled in.

After that the app always opens straight into Sour Player. Logins stay: the page's own storage, and the
Keychain vault (`vaultGet` / `vaultSet`, see `src/renderer/auth/vault.ts`) for when iOS clears it. Hermes
Music not answering (Tailscale off, away from home) shows the app's usual "can't reach" states instead of the
welcome screen. **Phone settings > Change address** opens the welcome screen over the app (Keep goes back).

Updates: web fixes no longer arrive through Hermes Music; they need a new app build. When Hermes Music 3.17.3+
says a newer iPhone build is out (`/api/iphone.ipa?info=1`, the newest `ios-v...` release; asked by the native
`newestApp`, because Hermes Music doesn't send CORS headers for it), one line says so and tells people to
update in SideStore. It sits at the bottom, just above the mini player and tab bar (`--phone-bottom-space`), so
page headers stay free. Closing it hides it for that version. Nothing shows when Hermes Music doesn't say.

Offline songs are kept in the page's CacheStorage (`src/renderer/features/sour/mobile/offline.ts`). WebKit only
keeps http(s) addresses there, so from `capacitor://localhost` the copies are filed under
`https://sour-offline.invalid/app/__offline/<id>` (never asked for over the network). At every start a song
listed as saved whose copy is gone (iOS cleared the storage) comes off the list and downloads again. Until the
copies are looked up (`loadWebOffline`, started by the player itself), a saved song gets no address: the song
left in the player waits for its copy instead of keeping the music server's address (`playerCopy`). When the
music server can't be reached (away from home without Tailscale), the "can't reach" screen has **Play your
downloads**: Downloads opens without the server and stays open (Android too; `worksWithoutServer` in
`src/renderer/hooks/use-server-authenticated.ts`); any other page goes back to the "can't reach" screen.

### Moving up from an app before 0.17

Apps before 0.17 ran Sour Player from Hermes Music's `/app/` page, so their settings and login sit in that
address's page storage, and their saved address is `sourHermesApp` (`http://host:3340/app/`). On the first
start of the new app, `savedServer` reports `legacy: true`; the welcome screen then calls `legacyData`, which
opens a hidden web view "at" each address the old app used (`loadHTMLString` with that base URL, nothing is
loaded from the network) and reads its `localStorage` and the two IndexedDB stores the app uses
(`keyval-store/keyval`: the queue, the Home background, cached lyrics; `sour-player/kv`: the Sour Stage
background), pictures as base64 in the `{ __sourBlob, type, name }` form of 0.16.3's desktop handoff. When the
new page has no login of its own, it takes over every key and record of the page that was signed in (or the
first one; `src/renderer/features/sour/mobile/ios-move-in.ts`) and reloads: the person stays signed in with
their settings, look, profile, queue and background pictures. The saved offline songs don't move (their copies
sit in the old address's browser cache): the list of them is emptied, and the playlists, albums, songs and
favourites picked for offline download again on Wi-Fi. It runs once (`sourMovedIn`). The old address becomes
the Hermes Music address.

Old apps that keep loading Hermes Music's `/app/` page get the 0.17 web build there once Hermes Music 3.18 is
out. That page still works in them (Change address uses their `setServer`, which goes back to their own
welcome screen) and shows the same "newer iPhone build" line, read from its own address.

### Native part (`native-ios/SourMedia.swift`)

`setup-ios.mjs` adds it to the generated `AppDelegate.swift` and makes `SourBridgeViewController` the
storyboard's view controller. It has: Now Playing on the lock screen and in Control Center, the remote
commands (headphones, AirPods, the car), background audio, the phone's volume, notifications, the connection
type, offline songs, QR codes, Sour Player TV (a second screen), the Keychain vault, and the Hermes Music
address (`setServer`, `savedServer`, `legacyData`, `newestApp`). The page reaches it through the `SourMedia`
plugin (`src/renderer/features/sour/mobile/android.ts`, `sourMedia(...)`).

### Building

`.github/workflows/ios.yml` (macOS runner): `SOUR_MOBILE=1 pnpm run build:web`, then here `npm install`,
`npm install @capacitor/ios@7.4.3`, `npx cap add ios`, `node setup-ios.mjs`, `npx cap sync ios` (copies the
web build in), then `xcodebuild`. Without Apple keys it makes the unsigned `.ipa` for SideStore / AltStore
(artifact `sour-player-ios`); `sour-tools/ios-release.sh` starts it and publishes the `ios-v...` release and
the SideStore list (`sidestore.json`, `sidestore-source.py`). The iPhone app can't be built on Windows.

### Simulator check

`.github/workflows/ios-check.yml` runs `ios-check/run.sh` on GitHub's Macs: XcodeGen UI tests
(`ios-check/SourUITests`) against a stand-in Hermes Music (`ios-check/fake-hermes.mjs`, reachable at a
Tailscale-style IP and name) and a mock music server (`ios-check/mock-subsonic.cjs`).

- `new`: a fresh install; the welcome screen (a page that isn't Hermes Music is turned down, then the
  Tailscale-style name), the sign-in, tabs, an album, a song playing, Now Playing upright and sideways, the
  newer-build line (low on the screen, clear of the headers), a second start (straight in, signed in),
  Change address to the IP; an album downloaded for offline (More > Download), still saved after a new
  start (not downloaded again), then with the music server cutting off every request Downloads' Play all
  plays the saved songs from their copies (CacheStorage under `capacitor://`); a start with the music server
  cut off: the "can't reach" screen's Play your downloads opens Downloads, which stays open, Home goes back
  to the "can't reach" screen, the saved album plays from its copies (no song asked of the server), and with
  the server back a new start goes straight in (a first tap there that does nothing is written down as a
  NOTE and tapped again); then with Hermes Music stopped: the app still starts
  signed in, the music server still works, Change address > Keep. The mock music server cuts requests off
  while `$SHOTS/music-server-down` exists and logs every song asked for in `$SHOTS/streams.log`. A test that
  stops with an error (not only a failed check) also fails the run, with a FAIL line in `notes.txt`.
- `upgrade`: the app friends have now (built from Alobinae/feishin's `v0.16.2` tag with that release's web
  build) signs in and plays Song 2; Hermes Music then serves this web build at `/app/` (still signed in, the
  newer-build line shows); then this app is installed over it (no welcome screen, still signed in, the
  address kept, the old queue's song still in the mini player: the queue's IndexedDB moved in).

Screenshots, `notes.txt` and the logs are in the run's `ios-check-new` / `ios-check-upgrade` artifacts. On
Xcode 16.4 with iOS 26.2, XCUITest sometimes reports the web view's frames at a third of their size, so taps
land in the wrong place: look at the screenshots before trusting a failed tap. In December the holiday
greeting sits low over the page: the tests close it, as people do. When something can't be found, a
`tree-*.txt` next to the screenshots has what XCUITest saw.
