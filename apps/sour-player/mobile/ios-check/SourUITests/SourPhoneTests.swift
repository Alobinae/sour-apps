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
//   testOffline (run.sh stopped Hermes Music): the app starts anyway (no welcome screen in the way),
//     still signed in, the music server still works, and Change address > Keep goes back.
// VARIANT=upgrade, from the app friends have now (0.16.2, its pages come from Hermes Music's /app/):
//   testOldApp: that app connects and signs in (only noted: it's not this code)
//   testOldAppNewWeb (Hermes Music now serves this web build at /app/): still signed in, and a line
//     says a newer iPhone build is out
//   testUpgrade (this app installed over it): no welcome screen, still signed in, the address kept.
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
        keyboardDone()
    }

    // the system's own questions (notifications, saving the password), the app's first-start guide and its
// "discard the queue?" question
    func prompts() {
        keyboardDone()
        for label in ["Allow", "OK"] where springboard.buttons[label].exists {
            springboard.buttons[label].tap()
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
    }

    // scrolls the page until the element can be tapped
    func reveal(_ el: XCUIElement) {
        for _ in 0..<8 where el.exists && !el.isHittable {
            app.swipeUp(velocity: .slow)
            sleep(1)
        }
    }

    // the mini player: the lowest thing on the screen that shows the playing song (0.17: the whole card is
    // one button, "Toggle fullscreen player", so the title inside it isn't an element of its own)
    func miniPlayer(_ title: String, wait: TimeInterval = 0) -> XCUIElement? {
        let until = Date().addingTimeInterval(wait)
        // the card's own button first; else the title, as a whole word ("Song 1" isn't "Song 12" in a list)
        let card = NSPredicate(format: "label CONTAINS[c] 'fullscreen player'")
        let named = NSPredicate(format: "label MATCHES[c] %@", ".*\\b\(NSRegularExpression.escapedPattern(for: title))\\b.*")
        repeat {
            let height = app.windows.firstMatch.frame.height
            for p in [card, named] {
                let found = app.descendants(matching: .any).matching(p)
                    .allElementsBoundByIndex
                    .filter { $0.exists && $0.frame.minY > height * 0.55 && $0.frame.height < 140 }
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

    // the newer-build line's close button (the one near the top of the screen)
    func lineCloseButton() -> XCUIElement? {
        let height = app.windows.firstMatch.frame.height
        return app.buttons.matching(NSPredicate(format: "label ==[c] 'Close'")).allElementsBoundByIndex
            .filter { $0.exists && $0.frame.minY < height * 0.2 }
            .first
    }

    // ---- a fresh install of this app

    func testIphone() throws {
        prefix = "a"
        app.launch()
        check(welcomeReady(40), "the welcome screen shows")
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
        let close = named("Close the Sour Stage")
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
            if let x = lineCloseButton() { tap(x) }
            check(gone(line, 10), "the line closes")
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
        check(openFirstAlbum(), "after the update: the music server works")
        shot("upgraded-album")
        openPhoneSettings()
        shot("upgraded-phone-settings")
        check(any(":3060").exists, "Phone settings shows the Hermes Music address the old app had")
    }
}
