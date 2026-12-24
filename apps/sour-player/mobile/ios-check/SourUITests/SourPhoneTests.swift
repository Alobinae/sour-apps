import XCTest

// Sour Player on a simulated iPhone (run.sh runs this on GitHub's Macs, with a stand-in Hermes Music
// and a mock music server reachable at a Tailscale-style name and IP). Since 0.17 the app carries its
// own Sour Player (capacitor://localhost) and only talks to Hermes Music over the network.
//
// VARIANT=new, a fresh install of this app:
//   testIphone: the welcome screen turns down a page that isn't Hermes Music, connects by the name (http
//     to a name with dots, which the old network settings blocked), the music server sign-in has the
//     address filled in; typing doesn't zoom the page in; the tabs, an album, a song playing and Now
//     Playing, upright and sideways; the newer-build line shows and closes; started again it goes
//     straight into the app, signed in; You > Phone settings > Change address connects by the IP.
//   testSaveAlbum: the first album's More > Download saves it for offline (Home > Downloads shows its songs).
//     It ends with the saved Song 1 left half way and the app closed, for the next start.
//   testSavedAlbumOffline: started again, the album is still saved (not downloaded again); then the mock
//     music server cuts off every request (as if it were gone) and Downloads' Play all plays the saved songs
//     (the page's CacheStorage, which only keeps http(s) addresses: the app's page is capacitor://localhost).
//     Song 1, the song the player was left half way into, has to begin at 0:00 again.
//   testStartWithoutMusicServer: the app starts with the music server cut off (someone away from home
//     without Tailscale): the can't-reach screen's "Play your downloads" opens Downloads, which stays open;
//     Home goes back to the can't-reach screen; the saved album plays from its copies (the music server isn't
//     asked for a song); with the server back a new start goes straight in, signed in.
//   testOffline (run.sh stopped Hermes Music): the app starts anyway (no welcome screen in the way),
//     still signed in, the music server still works, and Change address > Keep goes back.
// VARIANT=upgrade, from the app friends have now (0.16.2, its pages come from Hermes Music's /app/):
//   testOldApp: that app connects and signs in, and plays Song 2 (only noted: it's not this code)
//   testOldAppNewWeb (Hermes Music now serves this web build at /app/): still signed in, and a line
//     says a newer iPhone build is out
//   testUpgrade (this app installed over it): no welcome screen, still signed in, the address kept, and
//     Song 2 still in the mini player (the queue is in IndexedDB, which moves in too).
// Screenshots and notes.txt go to $SHOTS.
final class SourPhoneTests: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "com.anjalo.sourplayer")
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let env = ProcessInfo.processInfo.environment
    let host = "hermes.sourcheck.ts.net"
    let ip = "100.88.1.2"
    var count = 0
    var prefix = "a"
    // false: a check is only noted (the old app's steps)
    var strict = true

    var variant: String { env["VARIANT"] ?? "new" }
    var dir: String { env["SHOTS"] ?? NSTemporaryDirectory() }

    override func setUp() {
        continueAfterFailure = true
        XCUIDevice.shared.orientation = .portrait
    }

    // ---- helpers

    func note(_ line: String) {
        print("SOURCHECK [\(variant)] \(line)")
        let file = URL(fileURLWithPath: dir + "/notes.txt")
        let data = Data("[\(variant)] \(line)\n".utf8)
        if let handle = try? FileHandle(forWritingTo: file) {
            handle.seekToEndOfFile()
            handle.write(data)
            try? handle.close()
        } else {
            try? data.write(to: file)
        }
    }

    func check(_ ok: Bool, _ what: String) {
        note("\(ok ? "OK  " : strict ? "FAIL" : "NOTE") \(what)")
        if strict { XCTAssertTrue(ok, what) }
    }

    // what XCUITest sees on the screen, into the screenshots folder (when something can't be found)
    func tree(_ label: String) {
        try? app.debugDescription.write(toFile: dir + "/tree-\(prefix)-\(label).txt", atomically: true, encoding: .utf8)
    }

    func shot(_ label: String) {
        count += 1
        let image = XCUIScreen.main.screenshot()
        let file = String(format: "%@/%@%02d-%@.png", dir, prefix, count, label)
        try? image.pngRepresentation.write(to: URL(fileURLWithPath: file))
        let attachment = XCTAttachment(screenshot: image)
        attachment.name = label
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func any(_ text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", text)).firstMatch
    }

    func appears(_ text: String, _ timeout: TimeInterval = 25) -> Bool {
        any(text).waitForExistence(timeout: timeout)
    }

    func gone(_ el: XCUIElement, _ timeout: TimeInterval) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: el)
        return XCTWaiter.wait(for: [expectation], timeout: timeout) == .completed
    }

    func named(_ label: String) -> XCUIElement {
        let p = NSPredicate(format: "label ==[c] %@", label)
        for query in [app.buttons, app.links, app.radioButtons] {
            let el = query.matching(p).firstMatch
            if el.exists { return el }
        }
        return app.descendants(matching: .any).matching(p).firstMatch
    }

    func field(_ startsWith: String) -> XCUIElement {
        app.textFields.matching(NSPredicate(format: "label BEGINSWITH[c] %@", startsWith)).firstMatch
    }

    var welcomeBox: XCUIElement {
        app.textFields.matching(NSPredicate(format: "label CONTAINS[c] 'Hermes Music address' OR placeholderValue CONTAINS[c] 'umbrel.local'")).firstMatch
    }

    // the app with the phone tabs (signed in to the music server)
    var tabs: XCUIElement { named("Sour") }

    func tap(_ el: XCUIElement) {
        if el.isHittable {
            el.tap()
        } else {
            el.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        }
    }

    // a round icon button (an X), tapped where it is drawn. Since the owner's pixel drawings came to Sail phones,
    // WebKit can tell XCUITest such a button is much wider than it is (the newer-build line's 28 pt X came back
    // 195 pt wide, starting over the line's words), with only its right end right: a tap in its middle hit the words
    func tapDrawn(_ el: XCUIElement) {
        let f = el.frame
        guard f.height > 0, f.width > f.height * 1.6 else { return tap(el) }
        el.coordinate(withNormalizedOffset: CGVector(dx: (f.width - f.height / 2) / f.width, dy: 0.5)).tap()
    }

    // whatever is in the box, replaced (tapped at its right end, so the cursor is after the text)
    func replace(_ el: XCUIElement, _ text: String) {
        el.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.5)).tap()
        sleep(1)
        let current = (el.value as? String) ?? ""
        if !current.isEmpty, current != el.placeholderValue {
            el.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count + 2))
        }
        el.typeText(text)
    }

    // the keyboard's Done (so the next box isn't under the keyboard)
    func keyboardDone() {
        let done = app.buttons["Done"]
        if done.exists, done.isHittable {
            done.tap()
            sleep(1)
        }
    }

    func fill(_ el: XCUIElement, _ text: String) {
        tap(el)
        sleep(1)
        el.typeText(text)
        // a slow GitHub Mac can drop letters (the old app's user name once arrived as "t", so it never signed
        // in): what arrived is checked, and typed again one letter at a time (a password box shows dots, so
        // only their number is compared)
        let secure = el.elementType == .secureTextField
        let got = (el.value as? String) ?? ""
        if got.count != text.count || (!secure && got != text) {
            note("typing again (\(secure ? "\(got.count) of \(text.count) letters" : "'\(got)' instead of '\(text)'"))")
            el.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.5)).tap()
            sleep(1)
            el.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: got.count + 2))
            for letter in text {
                el.typeText(String(letter))
            }
        }
        keyboardDone()
    }

    // the system's own questions (notifications, saving the password), the app's first-start guide and its
// "discard the queue?" question
    func prompts() {
        keyboardDone()
        for label in ["Allow", "OK"] where springboard.buttons[label].exists {
            springboard.buttons[label].tap()
        }
        // the app's own "Sign in again" sheet would be closed by its "Not now" below and hide the cause: these
        // runs never expect it (the right password is typed), so it fails where it shows up
        if any("Sign in again").exists || any("Your password changed").exists {
            check(false, "the app didn't ask for the music server password again (its Sign in again sheet came up)")
        }
        for label in ["Not Now", "Never for This Website", "Skip", "Dismiss"] where named(label).exists {
            tap(named(label))
            sleep(1)
        }
        // playing a song while something else is queued asks first
        if any("Discard the current queue").exists, named("Confirm").exists {
            tap(named("Confirm"))
            sleep(2)
        }
        closeGreeting()
    }

    // the holiday greeting (December on GitHub's Macs: "Happy holidays! The Christmas (December) skin is on.")
    // sits low over the page until it's closed, as people close it: its Close (on its own row, the line's
    // Close is the same word)
    func closeGreeting() {
        let text = any("skin is on")
        guard text.exists else { return }
        let row = text.frame
        // (not the newer-build line's Close: since the Sail phone greeting sits at the same height, the line can
        // be over it, and then the greeting's Close, at its right end, is under the line)
        let line = any("update in SideStore")
        let lineClose = line.exists ? lineCloseButton(line)?.frame : nil
        let close = app.buttons.matching(NSPredicate(format: "label ==[c] 'Close'")).allElementsBoundByIndex
            .filter { $0.exists && $0.frame.midY > row.minY - 12 && $0.frame.midY < row.maxY + 12 && $0.frame != lineClose }
            .max { $0.frame.midX < $1.frame.midX }
        if let close {
            tapDrawn(close)
            sleep(1)
        }
    }

    // the top of what floats low over the page: the mini player, the tab bar, the newer-build line and the
    // holiday greeting (Sail: a tap on a row under them lands on them; on the mini player it opens Now Playing)
    func barsTop() -> CGFloat {
        let height = app.windows.firstMatch.frame.height
        var top = app.windows.firstMatch.frame.maxY
        if tabs.exists { top = min(top, tabs.frame.minY) }
        let floating = NSPredicate(format: "label CONTAINS[c] 'Open Now Playing' OR label CONTAINS[c] 'fullscreen player' OR label CONTAINS[c] 'update in SideStore' OR label CONTAINS[c] 'skin is on'")
        let low = app.descendants(matching: .any).matching(floating).allElementsBoundByIndex
            .filter { $0.exists && $0.frame.height > 0 && $0.frame.height < 140 && $0.frame.minY > height * 0.5 }
        for el in low { top = min(top, el.frame.minY) }
        return top
    }

    // scrolls the page until the element can be tapped and isn't under what floats low
    func reveal(_ el: XCUIElement) {
        let height = app.windows.firstMatch.frame.height
        for _ in 0..<10 where el.exists && (!el.isHittable || el.frame.maxY > barsTop() - 4) {
            if el.isHittable && el.frame.minY < height * 0.3 { break } // as far as it goes
            app.swipeUp(velocity: .slow)
            sleep(1)
        }
    }

    // drags the page by hand, without a fling: what is at y ends up at about y2 (on the left edge, where
    // pages have no buttons)
    func dragPage(from y: CGFloat, to y2: CGFloat) {
        let window = app.windows.firstMatch
        let origin = window.coordinate(withNormalizedOffset: .zero)
        let x = window.frame.width * 0.06
        origin.withOffset(CGVector(dx: x, dy: y))
            .press(forDuration: 0.15, thenDragTo: origin.withOffset(CGVector(dx: x, dy: y2)), withVelocity: .slow, thenHoldForDuration: 0.4)
    }

    // the mock music server's log has the song asked for (a player or a download), waiting up to `wait`
    func askedFor(_ id: String, wait: TimeInterval) -> Bool {
        let until = Date().addingTimeInterval(wait)
        repeat {
            if asked(id) > 0 { return true }
            sleep(1)
        } while Date() < until
        return asked(id) > 0
    }

    // the mini player: the lowest thing on the screen that shows the playing song (0.17: the whole card is
    // one button, "Toggle fullscreen player", so the title inside it isn't an element of its own)
    // cardOnly: only the card (a page that lists the songs, like Downloads, has rows with the same titles)
    func miniPlayer(_ title: String, wait: TimeInterval = 0, cardOnly: Bool = false) -> XCUIElement? {
        let until = Date().addingTimeInterval(wait)
        // the card's own button first; else the title, as a whole word ("Song 1" isn't "Song 12" in a list)
        let card = NSPredicate(format: "label CONTAINS[c] 'fullscreen player' OR label CONTAINS[c] 'Open Now Playing'")
        let named = NSPredicate(format: "label MATCHES[c] %@", ".*\\b\(NSRegularExpression.escapedPattern(for: title))\\b.*")
        repeat {
            let height = app.windows.firstMatch.frame.height
            for p in cardOnly ? [card] : [card, named] {
                // (not a song's row in a list: "Song 1 ... Lemon Drop · 0:40")
                let found = app.descendants(matching: .any).matching(p)
                    .allElementsBoundByIndex
                    .filter { $0.exists && $0.frame.minY > height * 0.55 && $0.frame.height < 140 && !$0.label.contains("·") }
                    .max { $0.frame.minY < $1.frame.minY }
                if let found { return found }
            }
            if Date() > until { return nil }
            sleep(1)
        } while true
    }

    // nothing cut off at the sides
    func inside(_ what: String, _ el: XCUIElement) {
        guard el.exists else {
            check(false, "\(what) is on the screen (it isn't there at all)")
            return
        }
        let screen = app.windows.firstMatch.frame
        let f = el.frame
        check(f.minX >= screen.minX - 1 && f.maxX <= screen.maxX + 1,
              "\(what) fits on the screen (\(Int(f.minX))-\(Int(f.maxX)) of \(Int(screen.width)))")
    }

    // after Connect: true once the welcome screen stayed gone for 3 seconds, false when it says why not
    func waitConnected() -> Bool {
        var goneFor = 0
        for _ in 0..<50 {
            if any("but it isn").exists || any("reach Hermes Music").exists || any("look like an address").exists {
                return false
            }
            goneFor = named("Connect").exists || welcomeBox.exists ? 0 : goneFor + 1
            if goneFor >= 3 { return true }
            sleep(1)
        }
        return false
    }

    func errorText() -> String {
        for hint in ["but it isn", "reach Hermes Music", "look like an address"] where any(hint).exists {
            return any(hint).label
        }
        return "no answer"
    }

    // the welcome screen, laid out (a box tapped before the styles load moves away from under the finger)
    func welcomeReady(_ timeout: TimeInterval) -> Bool {
        guard welcomeBox.waitForExistence(timeout: timeout) else { return false }
        for _ in 0..<10 where welcomeBox.frame.height < 30 { sleep(1) }
        sleep(1)
        return true
    }

    func typeAddress(_ address: String) -> Bool {
        tap(welcomeBox)
        sleep(1)
        welcomeBox.typeText(address)
        keyboardDone()
        tap(named("Connect"))
        let ok = waitConnected()
        note("\(address): \(ok ? "connected" : "turned down: \(errorText())")")
        return ok
    }

    // a fresh start of the app with that address typed on the welcome screen
    func connect(_ address: String, _ label: String) -> Bool {
        app.terminate()
        app.launch()
        guard welcomeReady(40) else {
            note("no welcome screen to type \(address) into")
            return false
        }
        check(!app.keyboards.firstMatch.exists, "no keyboard pops up by itself on the welcome screen")
        let ok = typeAddress(address)
        sleep(2)
        shot(label)
        return ok
    }

    func signIn(_ musicServer: String) {
        let url = field("URL")
        check(url.waitForExistence(timeout: 30), "the music server sign-in shows")
        sleep(3)
        check(!app.keyboards.firstMatch.exists, "no keyboard pops up by itself on the sign-in page")
        check(!any("Welcome to Sour Player").exists, "no setup guide over the sign-in page")
        shot("sign-in")
        prompts()
        let filled = (url.value as? String) ?? ""
        check(filled == musicServer, "the music server address is filled in (\(filled))")
        if filled != musicServer {
            replace(url, musicServer)
            keyboardDone()
        }
        let subsonic = named("OpenSubsonic")
        tap(subsonic.exists ? subsonic : any("OpenSubsonic"))
        let user = field("Username")
        let widthBefore = user.frame.width
        fill(user, "tester")
        fill(app.secureTextFields.firstMatch, "lemon-test-1")
        shot("typed")
        let widthAfter = user.frame.width
        check(abs(widthAfter - widthBefore) < 4, "typing doesn't zoom the page in (box \(Int(widthBefore)) -> \(Int(widthAfter)) wide)")
        tap(named("Add"))
        sleep(5)
        prompts()
    }

    // Home > Library > Albums > the first album (long names, like real soundtracks)
    func openFirstAlbum() -> Bool {
        prompts()
        tap(named("Home"))
        sleep(2)
        let albums = named("Albums")
        tap(albums.exists ? albums : any("Albums"))
        guard appears("Album 1", 25) else { return false }
        sleep(2)
        shot("albums")
        tap(any("Album 1"))
        return appears("Song 1", 25)
    }

    // Sour > Phone settings
    func openPhoneSettings() {
        tap(tabs)
        sleep(2)
        let row = any("Phone settings")
        reveal(row)
        tap(row)
        sleep(2)
    }

    // the newer-build line's close button (the Close on the same row as the line: since 0.17 it sits at the
    // bottom, above the mini player and tab bar). The leftmost one: in December the holiday greeting can sit under
    // the line, with its own Close at its right end, further right than the line's
    func lineCloseButton(_ line: XCUIElement) -> XCUIElement? {
        let row = line.frame
        return app.buttons.matching(NSPredicate(format: "label ==[c] 'Close'")).allElementsBoundByIndex
            .filter { $0.exists && $0.frame.midY > row.minY - 12 && $0.frame.midY < row.maxY + 12 }
            .min { $0.frame.midX < $1.frame.midX }
    }

    // the line must leave the top of the page (headers, back buttons) free: it sits low, just above the tab
    // bar (both measured in the web view, whose frames XCUITest sometimes reports scaled)
    func lineLeavesTopFree(_ line: XCUIElement) {
        let bar = tabs.frame
        let f = line.frame
        check(tabs.exists && f.minY > bar.minY * 0.6 && f.maxY <= bar.minY + 2,
              "the newer-build line sits low, above the tab bar and clear of page headers (y \(Int(f.minY))-\(Int(f.maxY)), tab bar at \(Int(bar.minY)))")
    }

    // Now Playing's close button (Sail's own Now Playing, or the Sour Stage in the older looks)
    var closeNowPlaying: XCUIElement {
        app.buttons.matching(NSPredicate(format: "label ==[c] 'Close Now Playing' OR label ==[c] 'Close the Sour Stage'")).firstMatch
    }

    // the mock music server cut off (every request, as if it were gone) or back: it looks for this file
    // (mock-subsonic.cjs, DOWN_FILE in run.sh)
    func musicServer(down: Bool) {
        let file = dir + "/music-server-down"
        if down {
            FileManager.default.createFile(atPath: file, contents: Data("down".utf8))
        } else {
            try? FileManager.default.removeItem(atPath: file)
        }
    }

    // how often the mock music server was asked for a song (its STREAM_LOG: "stream so2 whole", "down stream
    // so2 range"...); whole: only whole files that were sent, which are downloads (players ask for ranges)
    func asked(_ id: String, whole: Bool = false) -> Int {
        let log = (try? String(contentsOfFile: dir + "/streams.log", encoding: .utf8)) ?? ""
        return log.split(separator: "\n").filter { line in
            let words = line.split(separator: " ").map(String.init)
            return words.contains(id) && (!whole || (words.last == "whole" && words.first != "down"))
        }.count
    }

    // the page's title: "(1 / 5) Song 1 ... - Lemon Drop - Sour Player" while a queue plays ("" if none)
    func pageTitle() -> String {
        let el = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH '(' AND label CONTAINS[c] 'Sour Player'")).firstMatch
        return el.exists ? el.label : ""
    }

    // Home > Library > Downloads (false: there was no Downloads to tap, and nothing was tapped)
    func openDownloads() -> Bool {
        let home = named("Home")
        if home.exists {
            tap(home)
            sleep(2)
        }
        let tile = named("Downloads")
        let target = tile.exists ? tile : any("Downloads")
        guard target.waitForExistence(timeout: 5) else { return false }
        reveal(target)
        tap(target)
        sleep(2)
        return true
    }

    // where the song is, in seconds: Now Playing's seek line ("0:05 of 0:40"), else the first time shown
    func elapsed() -> Int? {
        let seconds = { (text: String) -> Int? in
            let parts = text.trimmingCharacters(in: .whitespaces).split(separator: ":").map { Int($0) }
            guard parts.count >= 2, !parts.contains(where: { $0 == nil }) else { return nil }
            return parts.reduce(0) { $0 * 60 + $1! }
        }
        let seek = app.descendants(matching: .any).matching(NSPredicate(format: "label ==[c] 'Seek'")).firstMatch
        if seek.exists, let value = seek.value as? String,
           let s = seconds(value.components(separatedBy: " of ").first ?? "") {
            return s
        }
        let time = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "^[0-9]{1,2}:[0-9]{2}$")).firstMatch
        return time.exists ? seconds(time.label) : nil
    }

    // after Downloads' Play all (the 5 saved songs of Album 1), with the music server gone: whether Song 1
    // plays, by Now Playing's time moving on, else by the page title going from Song 1 to Song 2 after it
    // played through. fromHome: the mini player may be looked for on Home too
    func savedSongsPlay(_ label: String, fromHome: Bool) -> Bool {
        let started = Date()
        let firstTitle = pageTitle()
        var card = miniPlayer("Song 1", wait: 10, cardOnly: true)
        if card == nil, fromHome, named("Home").exists {
            // (in case the mini player can't be reached from Downloads: from Home)
            tap(named("Home"))
            sleep(2)
            card = miniPlayer("Song 1", wait: 10, cardOnly: true)
        }
        if card == nil { tree("no-mini-player") }
        let song = card.flatMap { c in c.label.range(of: "Song [1-5]", options: .regularExpression).map { String(c.label[$0]) } }
        note("\(card == nil ? "NOTE no" : "a saved song in the") mini player\(song.map { ": \($0)" } ?? " that XCUITest can see")")
        var plays = false
        if let card {
            tap(card)
            _ = closeNowPlaying.waitForExistence(timeout: 15)
            sleep(2)
            let first = elapsed()
            sleep(6)
            let later = elapsed()
            shot(label)
            note("\(song ?? "the song") with the music server gone: \(first.map { String($0) } ?? "no time") -> \(later.map { String($0) } ?? "no time") s")
            plays = first != nil && later != nil && later! > first!
            if closeNowPlaying.exists { tap(closeNowPlaying) }
            sleep(1)
        }
        if !plays {
            // XCUITest can't see the page (after the "Discard the current queue?" question it was left with
            // only the page's title, "(1 / 5) Song 1 ... - Sour Player"): the title says which song of the queue
            // is on. A song of 0:40 that makes way for the next one after half a minute or more has played
            // through; one that can't play is skipped at once
            var sawFirst = firstTitle.hasPrefix("(1 / 5)") || song == "Song 1"
            var second: TimeInterval?
            while second == nil, Date().timeIntervalSince(started) < 80 {
                let title = pageTitle()
                if title.hasPrefix("(1 / 5)") { sawFirst = true }
                if title.hasPrefix("(2 / 5)") { second = Date().timeIntervalSince(started) }
                sleep(2)
            }
            shot("\(label)-title")
            note("by the page title: Song 1 on \(sawFirst ? "yes" : "no"), Song 2 after \(second.map { "\(Int($0)) s" } ?? "no") (now: \(pageTitle()))")
            if sawFirst, let second, second < 30 {
                // (the player was left half way into this very song before the start, see testSaveAlbum)
                note("Song 2 came early: Song 1 was skipped, or it carried on where the player had been instead of beginning at 0:00")
            }
            plays = sawFirst && (second ?? 0) >= 30
        }
        return plays
    }

    // ---- a fresh install of this app

    func testIphone() throws {
        prefix = "a"
        app.launch()
        // (the very first start after installing can take most of a minute on GitHub's Macs)
        check(welcomeReady(90), "the welcome screen shows")
        shot("welcome")

        // something that isn't Hermes Music (like an Umbrel's dashboard, without the :3340)
        check(!connect("127.0.0.1:3070", "not-hermes") && any("but it isn").exists, "a web page that isn't Hermes Music is turned down")

        // a Tailscale-style name over http (blocked by the old network settings)
        var server = "http://\(host):4533"
        let byName = connect("\(host):3060", "by-name")
        check(byName, "connects by a Tailscale-style name (\(host))")
        if !byName {
            server = "http://\(ip):4533"
            guard connect("\(ip):3060", "by-ip") else { return }
        }

        signIn(server)
        check(tabs.waitForExistence(timeout: 60), "signed in: the phone tabs show")
        sleep(4)
        prompts()
        shot("home")
        inside("the Sour tab", tabs)
        inside("the Home tab", named("Home"))
        check(named("Favorites").exists, "the Favorites tab is there")

        // an album and its first song
        check(openFirstAlbum(), "the albums show and the first one opens")
        sleep(2)
        shot("album")
        inside("the Sour tab on the album page", tabs)
        let song = any("Song 1")
        reveal(song)
        shot("album-songs")
        tap(song)
        sleep(4)
        prompts()
        check(miniPlayer("Song 1", wait: 15) != nil, "the song plays: the mini player shows")
        check(askedFor("so0", wait: 15), "the song plays: the music server was asked for it")
        shot("playing")

        // sideways: still the phone layout, nothing cut off
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(4)
        shot("sideways-album")
        check(tabs.exists, "sideways keeps the phone tabs")
        inside("the Sour tab sideways", tabs)
        tap(named("Home"))
        sleep(3)
        shot("sideways-home")

        // Now Playing (tap the mini player), sideways and upright
        if let card = miniPlayer("Song 1", wait: 10) { tap(card) }
        let close = closeNowPlaying
        check(close.waitForExistence(timeout: 15), "the mini player opens Now Playing")
        sleep(3)
        shot("sideways-now-playing")
        XCUIDevice.shared.orientation = .portrait
        sleep(4)
        shot("now-playing")
        if close.exists { tap(close) }
        sleep(2)

        // the stand-in Hermes Music says 0.17.1 is out (this build is 0.17.0): one line, and it closes
        let line = any("update in SideStore")
        check(line.waitForExistence(timeout: 30), "a line says a newer iPhone build is out")
        shot("update-line")
        if line.exists {
            lineLeavesTopFree(line)
            let x = lineCloseButton(line)
            note("the line at \(line.frame), its Close at \(x.map { "\($0.frame)" } ?? "none")")
            if let x { tapDrawn(x) }
            var closed = gone(line, 10)
            if !closed {
                // a person taps again when nothing happens: so does the check, and it is noted
                tree("line-stays"); shot("line-stays")
                if let x = lineCloseButton(line) { tapDrawn(x) }
                closed = gone(line, 10)
                note("NOTE the first tap on the line's Close did nothing; a second tap \(closed ? "closed it" : "didn't either")")
            }
            check(closed, "the line closes")
        }

        // started again: straight into the app, still signed in (log in once)
        // (GitHub's Macs are sometimes slow enough that a cold start takes most of a minute: wait, then look again)
        app.terminate()
        app.launch()
        var back = tabs.waitForExistence(timeout: 90)
        sleep(8)
        prompts()
        if !back { back = tabs.waitForExistence(timeout: 30) }
        shot("started-again")
        check(back && !welcomeBox.exists && !field("URL").exists, "started again: straight into the app, still signed in")
        check(!any("update in SideStore").exists, "a closed line stays closed")

        // Sour > Phone settings > Change address: the welcome screen over the app; the IP works too
        openPhoneSettings()
        shot("phone-settings")
        check(any("\(host):3060").exists, "Phone settings shows the Hermes Music address")
        let change = named("Change address")
        check(change.exists, "Phone settings has Change address")
        tap(change)
        check(welcomeReady(20), "Change address opens the welcome screen")
        shot("change-address")
        check(typeAddress("\(ip):3060"), "connects by a Tailscale-style IP (\(ip))")
        sleep(3)
        prompts()
        shot("by-ip")
        check(tabs.exists && !field("URL").exists, "still signed in after changing the address")
        openPhoneSettings()
        check(any("\(ip):3060").exists, "Phone settings shows the new address")
        shot("phone-settings-ip")
    }

    // the first album, saved for offline (More > Download)
    func testSaveAlbum() throws {
        prefix = "c"
        app.launch()
        check(tabs.waitForExistence(timeout: 90), "started again for the offline album: the phone tabs show")
        sleep(6)
        prompts()
        guard openFirstAlbum() else {
            check(false, "the first album opens (to save it for offline)")
            return
        }
        sleep(2)
        check(named("More").exists, "the album page has More")
        // The menu comes up under the finger, and an item that has a menu of its own opens it when it lands
        // there (submenus open on hover, and after a tap the "mouse" stays where the finger was): Favorite's
        // menu then covers Download. So More goes to the middle of the screen first, where what lands under
        // the finger (Play as videos .. Pin to sidebar) has none; if a menu still stays open, try once more.
        var chosen = false
        for (attempt, place) in [CGFloat(0.52), 0.47].enumerated() where !chosen {
            let more = named("More")
            let height = app.windows.firstMatch.frame.height
            if more.exists, abs(more.frame.midY - height * place) > height * 0.06 {
                dragPage(from: more.frame.midY, to: height * place)
                sleep(2)
            }
            tap(more)
            let download = named("Download")
            let offered = download.waitForExistence(timeout: 10)
            if attempt == 0 { check(offered, "More offers Download") }
            sleep(1)
            shot("album-more")
            guard offered else { break }
            tap(download)
            sleep(3)
            chosen = !named("Download").exists
            if !chosen {
                note("NOTE the album menu stayed open after Download (a menu that opened by itself under the finger was over it)")
                shot("album-menu-stuck")
                // a tap outside closes the menus
                app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)).tap()
                sleep(2)
                if named("Download").exists {
                    app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)).tap()
                    sleep(2)
                }
            }
        }
        shot("album-downloading")
        check(openDownloads(), "Home > Library > Downloads opens")
        shot("downloads")
        // the simulator's network may not count as Wi-Fi: then download on any network
        var saved = appears("5 songs", 30)
        if !saved, any("Waiting for Wi-Fi").exists {
            note("the simulator's network isn't Wi-Fi to the app: Only download on Wi-Fi switched off")
            let wifiOnly = any("Only download on Wi-Fi")
            reveal(wifiOnly)
            tap(wifiOnly)
            sleep(1)
            let now = named("Download now")
            reveal(now)
            tap(now)
            saved = appears("5 songs", 60)
        }
        if !saved { saved = appears("5 songs", 60) }
        shot("downloaded")
        check(saved, "the album is saved for offline (Downloads: 5 songs)")

        // For the next start: Song 1 of the saved album left half way, and the app closed there. Downloads' Play
        // all then starts a new queue with the very song the player already holds, and that song has to begin at
        // 0:00 (savedSongsPlay: Song 2 only after half a minute). Before, the player was left on Song 1 only by
        // chance: the one time it was, the song carried on where it had been
        let playAll = named("Play all")
        if saved, playAll.exists {
            tap(playAll)
            sleep(3)
            prompts()
            var title = pageTitle()
            for _ in 0..<10 where !title.hasPrefix("(1 / 5)") {
                sleep(1)
                title = pageTitle()
            }
            sleep(20)
            title = pageTitle()
            note("left for the next start, about 20 s into it: \(title.isEmpty ? "NOTE no song (the page has no title to read)" : title)")
            app.terminate()
        }
    }

    // started again with the album saved; then the music server goes away and a saved song plays
    func testSavedAlbumOffline() throws {
        prefix = "d"
        musicServer(down: false)
        app.launch()
        check(tabs.waitForExistence(timeout: 90), "started again with the album saved: the phone tabs show")
        sleep(6)
        prompts()
        check(openDownloads(), "Home > Library > Downloads opens")
        check(appears("5 songs", 30), "after a new start the album is still saved (Downloads: 5 songs)")
        shot("downloads-again")
        // a copy that was gone after the new start would have been downloaded again (loadWebOffline)
        let downloads = asked("so2", whole: true)
        note("Song 3 downloaded from the music server \(downloads) time(s) so far")
        check(downloads == 1, "the saved copies are still there after a new start (Song 3 wasn't downloaded again)")

        check(any("Song 3").exists, "Downloads lists Song 3")

        // the music server goes away: from now on every request to it is cut off. Downloads' Play all plays
        // the saved songs (a row's tap isn't sure to land on that row in this list)
        musicServer(down: true)
        let playAll = named("Play all")
        check(playAll.exists, "Downloads has Play all")
        tap(playAll)
        sleep(3)
        prompts()
        check(savedSongsPlay("plays-without-music-server", fromHome: true),
              "a saved song plays with the music server gone (CacheStorage works under capacitor://)")
        let tried = asked("down")
        check(tried == 0, "it played from the saved copies (the music server wasn't asked for a song: \(tried) time(s))")
        musicServer(down: false)
    }

    // The app started with the music server cut off (every request to it dropped, as if it were gone; it still
    // notes each song asked for): what someone away from home without Tailscale gets. The can't-reach screen's
    // "Play your downloads" opens Downloads without the server, Downloads stays open once the app gives up on
    // the server, Home goes back to the can't-reach screen, and the saved album plays from its copies. With the
    // server back, a new start goes straight in, signed in.
    func testStartWithoutMusicServer() throws {
        prefix = "e"
        musicServer(down: true)
        let triedBefore = asked("down")
        let launched = Date()
        app.launch()
        let reach = any("reach your music server")
        let reached = reach.waitForExistence(timeout: 90)
        let gaveUpAfter = Date().timeIntervalSince(launched)
        sleep(2)
        prompts()
        shot("start-without-music-server")
        check(reached, "started with the music server gone: the can't-reach screen shows (after \(Int(gaveUpAfter)) s)")
        note("on the can't-reach screen: tabs \(tabs.exists ? "shown" : "not shown")")
        // (the song left in the player has a saved copy: it waits for it instead of asking the server)
        note("songs asked of the music server while the app started: \(asked("down") - triedBefore)")

        // the way to the saved songs: true once Downloads shows (its Play all, and "5 songs" for the saved album;
        // the can't-reach screen itself says "The 5 songs you saved...")
        let playAll = named("Play all")
        func downloadsShows(_ timeout: TimeInterval) -> Bool {
            playAll.waitForExistence(timeout: timeout) && !reach.exists && any("5 songs").exists
        }
        func playYourDownloads(_ label: String) -> Bool {
            let button = any("Play your downloads")
            guard button.waitForExistence(timeout: 10) else {
                tree("no-play-your-downloads-\(label)")
                return false
            }
            reveal(button)
            tap(button)
            var opened = downloadsShows(8)
            if !opened && reach.exists && button.exists {
                // once in the simulator the first tap after the start did nothing (the screen stayed, still
                // trying by itself): written down, then tapped again as someone would
                note("NOTE \(label): the first tap on Play your downloads didn't open Downloads; tapped again")
                tree("\(label)-first-tap")
                tap(button)
                opened = downloadsShows(20)
            }
            shot(label)
            if !opened { tree(label) }
            return opened
        }
        check(playYourDownloads("downloads-without-music-server"),
              "the can't-reach screen's Play your downloads opens Downloads without the music server (5 songs)")
        // the login check meanwhile gives up on the server again (it asks every address a few times, as long as
        // it took before the can't-reach screen showed): Downloads has to stay
        sleep(UInt32(min(60, max(15, gaveUpAfter + 5))))
        prompts()
        shot("downloads-stay")
        check(playAll.exists && !reach.exists, "Downloads stays open once the app gives up on the music server")

        // leaving Downloads while the server is still gone: the can't-reach screen again (not a page that can't
        // load); and from there Downloads again
        let home = named("Home")
        check(home.exists, "Downloads has the Home tab (without the music server)")
        if home.exists {
            tap(home)
            check(reach.waitForExistence(timeout: 30), "Home while the music server is still gone: the can't-reach screen")
            sleep(2)
            shot("home-without-music-server")
            check(playYourDownloads("downloads-again-without-music-server"),
                  "back on the can't-reach screen, Play your downloads opens Downloads again")
        }

        // the saved album plays from its copies (last: after the "Discard the current queue?" question XCUITest
        // may not see the page any more)
        check(playAll.exists, "Downloads has Play all (without the music server)")
        if playAll.exists {
            tap(playAll)
            sleep(3)
            prompts()
            check(savedSongsPlay("plays-after-start-without-music-server", fromHome: false),
                  "the saved album plays after a start without the music server")
            let tried = asked("down") - triedBefore
            check(tried == 0, "after a start without the music server the saved album played from its copies (the music server wasn't asked for a song: \(tried) time(s))")
        }

        // the server is back: a new start goes straight in, signed in, as always
        musicServer(down: false)
        app.terminate()
        app.launch()
        let back = tabs.waitForExistence(timeout: 90)
        sleep(6)
        prompts()
        shot("music-server-back")
        check(back && !reach.exists && !field("URL").exists, "the music server back: a new start goes straight in, signed in")
        check(openFirstAlbum(), "the music server back: an album opens")
    }

    func testOffline() throws {
        prefix = "b"
        app.launch()
        // no welcome screen in the way any more: the app starts, signed in
        let started = tabs.waitForExistence(timeout: 90)
        sleep(6)
        prompts()
        shot("offline")
        check(started && !welcomeBox.exists, "with Hermes Music gone, the app starts anyway (no welcome screen in the way)")
        check(!field("URL").exists, "with Hermes Music gone, still signed in to the music server")
        check(!app.keyboards.firstMatch.exists, "no keyboard pops up by itself")

        // the music server doesn't need Hermes Music
        check(openFirstAlbum(), "the music server still works: an album opens")
        sleep(2)
        shot("offline-album")

        // Change address, then Keep: back to the app
        openPhoneSettings()
        let change = named("Change address")
        tap(change)
        check(welcomeReady(20), "Change address opens the welcome screen while Hermes Music is gone")
        shot("offline-change")
        let keep = any("Keep ")
        check(keep.exists, "the welcome screen offers to keep the address")
        tap(keep)
        check(gone(welcomeBox, 10), "Keep goes back to the app")
        sleep(2)
        shot("offline-kept")
    }

    // ---- from the app friends have now (0.16.2) to this one

    func testOldApp() throws {
        prefix = "u"
        strict = false
        var server = "http://\(host):4533"
        if !connect("\(host):3060", "old-connected") {
            server = "http://\(ip):4533"
            _ = connect("\(ip):3060", "old-connected-ip")
        }
        signIn(server)
        let signed = tabs.waitForExistence(timeout: 60)
        sleep(4)
        prompts()
        shot("old-signed-in")
        note("\(signed ? "OK  " : "FAIL") the app friends have now: connected and signed in")
        XCTAssertTrue(signed, "the old app has to be signed in for the upgrade check")

        // something in the queue (kept in IndexedDB): it has to come along to the new app
        guard signed, openFirstAlbum() else {
            note("NOTE the app friends have now: no album to play from")
            return
        }
        let song = any("Song 2")
        reveal(song)
        tap(song)
        sleep(4)
        prompts()
        let playing = miniPlayer("Song 2", wait: 15) != nil
        shot("old-playing")
        note(playing ? "OK   the app friends have now: Song 2 is playing" : "NOTE the app friends have now: Song 2 didn't start")
    }

    func testOldAppNewWeb() throws {
        prefix = "v"
        app.launch()
        let signed = tabs.waitForExistence(timeout: 90)
        sleep(6)
        prompts()
        shot("old-app-new-web")
        check(signed && !field("URL").exists, "the app friends have now, with this web build from Hermes Music: still signed in")
        let line = any("update in SideStore")
        check(line.waitForExistence(timeout: 30), "it says a newer iPhone build is out (update in SideStore)")
        shot("old-app-update-line")
    }

    func testUpgrade() throws {
        prefix = "w"
        app.launch()
        let signed = tabs.waitForExistence(timeout: 90)
        sleep(6)
        prompts()
        shot("upgraded")
        check(!welcomeBox.exists, "after the update: no welcome screen (the Hermes Music address came along)")
        check(signed && !field("URL").exists, "after the update: still signed in (the old app's login moved in)")
        let notes = (try? String(contentsOfFile: dir + "/notes.txt", encoding: .utf8)) ?? ""
        if notes.contains("Song 2 is playing") {
            // (the old app may have gone on to the next song by then: Song 2 or a later one of the album)
            let card = miniPlayer("Song 2", wait: 20)
            let song = card.flatMap { c in c.label.range(of: "Song [2-5]", options: .regularExpression).map { String(c.label[$0]) } }
            check(song != nil, "after the update: the queue came along (\(song ?? "no song of the old queue") in the mini player: IndexedDB moved in)")
        } else {
            note("NOTE the old app didn't play anything: the queue's move isn't checked")
        }
        check(openFirstAlbum(), "after the update: the music server works")
        shot("upgraded-album")
        openPhoneSettings()
        shot("upgraded-phone-settings")
        check(any(":3060").exists, "Phone settings shows the Hermes Music address the old app had")
    }
}
