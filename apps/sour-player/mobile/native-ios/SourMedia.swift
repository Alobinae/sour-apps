// ---- Sour Player for iPhone (added to AppDelegate.swift by setup-ios.mjs) ----
// The web app's way into iOS: what's playing on the lock screen and Control Center (and the
// headphone / AirPods buttons), notifications, the connection type (data saver), offline songs
// and QR codes, the login vault. Updates come through SideStore (the page shows a line when Hermes Music
// knows of a newer build), so the in-app updater is off here.

import AVFoundation
import Capacitor
import CoreImage
import MediaPlayer
import Network
import Security
import UserNotifications
import WebKit

@objc(SourMediaPlugin)
public class SourMediaPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SourMediaPlugin"
    public let jsName = "SourMedia"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setQueue", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notify", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "network", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takeIntent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveOffline", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listOffline", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeOffline", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearOffline", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "qr", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scanQr", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "musicSearch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setIcon", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadUpdate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "installUpdate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setServer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "savedServer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keepAwake", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "volume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVolume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tvShow", returnType: CAPPluginReturnPromise),
        // (0.17) the app carries its own Sour Player: moving in from the older app, and its newest build
        CAPPluginMethod(name: "legacyData", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "newestApp", returnType: CAPPluginReturnPromise),
        // (0.17) the vault (the extension at the end of this file)
        CAPPluginMethod(name: "vaultGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultRemove", returnType: CAPPluginReturnPromise),
    ]

    private let monitor = NWPathMonitor()
    private var netType = "wifi"
    private var playing = false
    private var artUrl = ""
    private var artwork: MPMediaItemArtwork?

    private func send(_ action: String, _ extra: [String: Any] = [:]) {
        var data = extra
        data["action"] = action
        notifyListeners("action", data: data)
    }

    override public func load() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default)
        try? session.setActive(true)
        volumeWatch = session.observe(\.outputVolume, options: [.new]) { [weak self] s, _ in
            self?.notifyListeners("volume", data: ["value": s.outputVolume])
        }
        watchScreens()

        let cc = MPRemoteCommandCenter.shared()
        cc.playCommand.addTarget { [weak self] _ in self?.send("play"); return .success }
        cc.pauseCommand.addTarget { [weak self] _ in self?.send("pause"); return .success }
        cc.togglePlayPauseCommand.addTarget { [weak self] _ in
            guard let self = self else { return .commandFailed }
            self.send(self.playing ? "pause" : "play")
            return .success
        }
        cc.nextTrackCommand.addTarget { [weak self] _ in self?.send("next"); return .success }
        cc.previousTrackCommand.addTarget { [weak self] _ in self?.send("previous"); return .success }
        cc.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let e = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            self?.send("seek", ["position": e.positionTime])
            return .success
        }

        monitor.pathUpdateHandler = { [weak self] path in
            if path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet) { self?.netType = "wifi" }
            else if path.usesInterfaceType(.cellular) { self?.netType = "cellular" }
            else { self?.netType = path.status == .satisfied ? "other" : "none" }
        }
        monitor.start(queue: DispatchQueue.global(qos: .utility))

        // headphones / AirPods / the car: unplugged pauses, plugged in can play
        NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return }
            let output = AVAudioSession.sharedInstance().currentRoute.outputs.first
            let bluetooth = [AVAudioSession.Port.bluetoothA2DP, .bluetoothLE, .bluetoothHFP, .carAudio].contains(output?.portType ?? .builtInSpeaker)
            if reason == .oldDeviceUnavailable { self?.send("noisy") }
            if reason == .newDeviceAvailable {
                self?.notifyListeners("device", data: ["connected": true, "bluetooth": bluetooth, "name": output?.portName ?? ""])
            }
        }
    }

    // ---------- the phone's volume (the side buttons move it too): the slider in the app's player. iOS only
    // lets apps move it through its own volume slider, so one sits out of sight ----------
    private let volumeView = MPVolumeView(frame: CGRect(x: -2000, y: -2000, width: 10, height: 10))
    private var volumeWatch: NSKeyValueObservation?

    @objc func volume(_ call: CAPPluginCall) {
        call.resolve(["value": AVAudioSession.sharedInstance().outputVolume])
    }

    @objc func setVolume(_ call: CAPPluginCall) {
        let value = Float(max(0, min(1, call.getDouble("value") ?? 1)))
        DispatchQueue.main.async {
            if self.volumeView.superview == nil { self.bridge?.viewController?.view.addSubview(self.volumeView) }
            if let slider = self.volumeView.subviews.compactMap({ $0 as? UISlider }).first {
                slider.setValue(value, animated: false)
                slider.sendActions(for: .valueChanged)
            }
            call.resolve()
        }
    }

    // ---------- Sour Player TV (part of the app since 0.11): while Screen Mirroring, AirPlay or a cable is on,
    // the TV shows the party big and without buttons; the phone keeps the controls ----------
    private var tvWindow: UIWindow?
    private var tvWeb: WKWebView?
    private var tvPulse: Timer?
    private var tvAddress: String?

    @objc func tvShow(_ call: CAPPluginCall) {
        tvAddress = call.getString("url")
        DispatchQueue.main.async {
            self.updateTV()
            call.resolve(["screens": UIScreen.screens.count - 1])
        }
    }

    private func updateTV() {
        guard UIScreen.screens.count > 1, let address = tvAddress, let url = URL(string: address) else {
            closeTV()
            return
        }
        let screen = UIScreen.screens[1]
        if tvWindow == nil || tvWindow?.screen != screen {
            closeTV()
            let window = UIWindow(frame: screen.bounds)
            window.screen = screen
            let controller = UIViewController()
            controller.view.backgroundColor = UIColor(red: 0.043, green: 0.043, blue: 0.059, alpha: 1)
            let config = WKWebViewConfiguration()
            config.allowsInlineMediaPlayback = true
            config.mediaTypesRequiringUserActionForPlayback = []
            let web = WKWebView(frame: controller.view.bounds, configuration: config)
            web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            web.isOpaque = false
            web.backgroundColor = controller.view.backgroundColor
            web.scrollView.isScrollEnabled = false
            web.scrollView.contentInsetAdjustmentBehavior = .never
            controller.view.addSubview(web)
            window.rootViewController = controller
            window.isHidden = false
            tvWindow = window
            tvWeb = web
            // iOS treats the TV's page like a background page (slow timers): nudge it every second
            tvPulse = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                self?.tvWeb?.evaluateJavaScript("window.tvPulse && window.tvPulse()", completionHandler: nil)
            }
        }
        if tvWeb?.url?.absoluteString != address { tvWeb?.load(URLRequest(url: url)) }
    }

    private func closeTV() {
        tvPulse?.invalidate()
        tvPulse = nil
        tvWeb = nil
        tvWindow?.isHidden = true
        tvWindow = nil
    }

    private func watchScreens() {
        for name in [UIScreen.didConnectNotification, UIScreen.didDisconnectNotification] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                self?.updateTV()
                self?.notifyListeners("tv", data: ["screens": UIScreen.screens.count - 1])
            }
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        playing = call.getBool("playing", false)
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: call.getString("title", ""),
            MPMediaItemPropertyArtist: call.getString("artist", ""),
            MPMediaItemPropertyAlbumTitle: call.getString("album", ""),
            MPMediaItemPropertyPlaybackDuration: call.getDouble("duration", 0),
            MPNowPlayingInfoPropertyElapsedPlaybackTime: call.getDouble("position", 0),
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
        ]
        let art = call.getString("art", "")
        if art != artUrl {
            artUrl = art
            artwork = nil
            if let url = URL(string: art), art.hasPrefix("http") {
                URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
                    guard let self = self, let data = data, let image = UIImage(data: data), art == self.artUrl else { return }
                    self.artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
                    DispatchQueue.main.async {
                        var now = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
                        now[MPMediaItemPropertyArtwork] = self.artwork
                        MPNowPlayingInfoCenter.default().nowPlayingInfo = now
                    }
                }.resume()
            }
        }
        if let artwork = artwork { info[MPMediaItemPropertyArtwork] = artwork }
        DispatchQueue.main.async {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = info
            MPNowPlayingInfoCenter.default().playbackState = self.playing ? .playing : .paused
        }
        call.resolve()
    }

    @objc func setQueue(_ call: CAPPluginCall) { call.resolve() }

    @objc func info(_ call: CAPPluginCall) {
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
        let code = Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "0") ?? 0
        call.resolve(["version": version, "code": code, "platform": "ios"])
    }

    @objc func notify(_ call: CAPPluginCall) {
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { call.resolve(); return }
            let content = UNMutableNotificationContent()
            content.title = call.getString("title", "Sour Player")
            content.body = call.getString("text", "")
            content.sound = .default
            center.add(UNNotificationRequest(identifier: call.getString("id", UUID().uuidString), content: content, trigger: nil))
            call.resolve()
        }
    }

    @objc func network(_ call: CAPPluginCall) { call.resolve(["type": netType]) }

    @objc func takeIntent(_ call: CAPPluginCall) { call.resolve([:]) }

    // ---- offline songs, in the app's own Documents folder

    private var offlineDir: URL {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("offline")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func safe(_ id: String) -> String {
        String(id.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" ? $0 : "_" })
    }

    @objc func saveOffline(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let link = call.getString("url"), let url = URL(string: link) else {
            call.reject("Missing song")
            return
        }
        let ext = call.getString("ext", "mp3").filter { $0.isLetter || $0.isNumber }
        let target = offlineDir.appendingPathComponent("\(safe(id)).\(ext)")
        URLSession.shared.downloadTask(with: url) { tmp, _, error in
            guard let tmp = tmp, error == nil else { call.reject("Download failed"); return }
            try? FileManager.default.removeItem(at: target)
            do {
                try FileManager.default.moveItem(at: tmp, to: target)
                let size = (try? FileManager.default.attributesOfItem(atPath: target.path)[.size] as? Int) ?? 0
                call.resolve(["path": target.path, "size": size])
            } catch {
                call.reject("Could not save it")
            }
        }.resume()
    }

    @objc func listOffline(_ call: CAPPluginCall) {
        let files = (try? FileManager.default.contentsOfDirectory(at: offlineDir, includingPropertiesForKeys: [.fileSizeKey])) ?? []
        call.resolve(["files": files.map { f -> [String: Any] in
            ["file": f.deletingPathExtension().lastPathComponent, "path": f.path, "size": (try? f.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0]
        }])
    }

    @objc func removeOffline(_ call: CAPPluginCall) {
        let prefix = safe(call.getString("id", "")) + "."
        for f in (try? FileManager.default.contentsOfDirectory(at: offlineDir, includingPropertiesForKeys: nil)) ?? [] where f.lastPathComponent.hasPrefix(prefix) {
            try? FileManager.default.removeItem(at: f)
        }
        call.resolve()
    }

    @objc func clearOffline(_ call: CAPPluginCall) {
        try? FileManager.default.removeItem(at: offlineDir)
        call.resolve()
    }

    // ---- QR codes (listen along and Group Play invites)

    @objc func qr(_ call: CAPPluginCall) {
        guard let filter = CIFilter(name: "CIQRCodeGenerator") else { call.reject("No QR codes"); return }
        filter.setValue(Data(call.getString("text", "").utf8), forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 12, y: 12)),
              let cg = CIContext().createCGImage(output, from: output.extent),
              let png = UIImage(cgImage: cg).pngData() else { call.reject("Couldn't make the code"); return }
        call.resolve(["image": "data:image/png;base64," + png.base64EncodedString()])
    }

    @objc func scanQr(_ call: CAPPluginCall) {
        call.reject("Scan the code with the iPhone Camera app for now")
    }

    @objc func musicSearch(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: "shazam://"), UIApplication.shared.canOpenURL(url) {
                UIApplication.shared.open(url)
                call.resolve()
            } else {
                call.reject("Open Control Center and tap Music Recognition (the Shazam button)")
            }
        }
    }

    @objc func setIcon(_ call: CAPPluginCall) { call.resolve() }

    // Sour Player TV: the phone is mirrored to the TV, so it must not lock itself
    @objc func keepAwake(_ call: CAPPluginCall) {
        let on = call.getBool("on", false)
        DispatchQueue.main.async { UIApplication.shared.isIdleTimerDisabled = on }
        call.resolve()
    }

    // ---- your Hermes Music. From 0.17 the app carries its own Sour Player (capacitor://localhost) and talks to
    // Hermes Music and the music server over the network, like the computer app. setServer checks that Hermes
    // Music answers at what was typed and keeps the address (the page keeps a copy too); an empty address
    // forgets it. The page itself never moves any more: before 0.17 the app ran Sour Player from Hermes Music's
    // /app/ page instead (legacyKey), so web fixes came with Hermes. Now they come with a new app build.

    static let hermesKey = "sourHermes"
    static let legacyKey = "sourHermesApp"
    static let knownKey = "sourHermesKnown"
    static let movedKey = "sourMovedIn"

    @objc func setServer(_ call: CAPPluginCall) {
        let text = call.getString("url", "").trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty {
            UserDefaults.standard.removeObject(forKey: SourMediaPlugin.hermesKey)
            UserDefaults.standard.removeObject(forKey: SourMediaPlugin.legacyKey)
            call.resolve(["url": ""])
            return
        }
        let candidates = SourMediaPlugin.hermesCandidates(text)
        guard let first = candidates.first, let host = URLComponents(string: first)?.host else {
            call.reject("That doesn't look like an address", "address")
            return
        }
        let shown = text.replacingOccurrences(of: "http://", with: "").replacingOccurrences(of: "https://", with: "")
        probe(candidates, 0, false) { found, id, notHermes in
            guard let base = found else {
                if notHermes {
                    call.reject("Something answered at \(shown), but it isn't Hermes Music. Its address ends in :3340, like umbrel.local:3340.", "notHermes")
                } else if SourMediaPlugin.isTailscale(host) {
                    call.reject("Couldn't reach Hermes Music at \(shown). Is Tailscale on? SideStore's VPN switches it off: turn Tailscale back on when SideStore is done.", "tailscale")
                } else if SourMediaPlugin.isLocal(host) {
                    call.reject("Couldn't reach Hermes Music at \(shown). That address only works on your home Wi-Fi, and Sour Player needs Local Network access (Settings > Privacy & Security > Local Network).", "local")
                } else {
                    call.reject("Couldn't reach Hermes Music at \(shown). Check the address, and that the phone is on your home Wi-Fi or Tailscale.", "unreachable")
                }
                return
            }
            UserDefaults.standard.set(base, forKey: SourMediaPlugin.hermesKey)
            // (an app that found Hermes Music itself has nothing older to move in)
            UserDefaults.standard.set(true, forKey: SourMediaPlugin.movedKey)
            SourMediaPlugin.remember(base)
            call.resolve(["url": base, "id": id])
        }
    }

    // the Hermes Music address (an app from before 0.17 kept its /app/ page instead), the addresses that worked
    // before, and whether an older app's settings and login are still to move in (legacyData)
    @objc func savedServer(_ call: CAPPluginCall) {
        let defaults = UserDefaults.standard
        let legacy = SourMediaPlugin.legacyBase()
        let saved = defaults.string(forKey: SourMediaPlugin.hermesKey)
        let known = defaults.stringArray(forKey: SourMediaPlugin.knownKey) ?? []
        call.resolve([
            "url": saved ?? legacy ?? "",
            "known": known,
            "legacy": saved == nil && (legacy != nil || !known.isEmpty) && !defaults.bool(forKey: SourMediaPlugin.movedKey),
            // this app carries its own Sour Player ("failed" is still there for pages made for older apps)
            "bundled": true,
            "failed": "",
        ])
    }

    static func legacyBase() -> String? {
        guard let app = UserDefaults.standard.string(forKey: legacyKey), app.hasSuffix("/app/") else { return nil }
        return String(app.dropLast(5))
    }

    // Sour Player's page in the Settings app (Local Network, notifications)
    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    // what was typed -> the addresses to try: http:// when there's none, Hermes Music's port (3340)
    // first when none was typed. Hermes always sits at the top, so a path (like /app/) is dropped.
    static func hermesCandidates(_ typed: String) -> [String] {
        var text = typed
        if !text.contains("://") { text = "http://" + text }
        guard let c = URLComponents(string: text), let scheme = c.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = c.host, !host.isEmpty else { return [] }
        let h = host.contains(":") ? "[\(host)]" : host
        if let port = c.port { return ["\(scheme)://\(h):\(port)"] }
        return ["http://\(h):3340", "\(scheme)://\(h)"]
    }

    // one address after another until Hermes Music answers (its /api/status, not just any web page:
    // an Umbrel's own dashboard answers without the :3340 too). Asked from here, not the page, so an
    // address that doesn't send the headers a page needs still gets a clear answer.
    private func probe(_ list: [String], _ i: Int, _ notHermes: Bool, _ done: @escaping (String?, String, Bool) -> Void) {
        guard i < list.count, let url = URL(string: list[i] + "/api/status") else {
            done(nil, "", notHermes)
            return
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        request.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: request) { data, response, error in
            if error == nil, let http = response as? HTTPURLResponse {
                if http.statusCode == 200, let data = data,
                   let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   json["workers"] != nil || json["library"] != nil {
                    done(list[i], json["id"] as? String ?? "", false)
                } else {
                    self.probe(list, i + 1, true, done)
                }
                return
            }
            self.probe(list, i + 1, notHermes, done)
        }.resume()
    }

    static func remember(_ base: String) {
        var known = UserDefaults.standard.stringArray(forKey: knownKey) ?? []
        known.removeAll { $0 == base }
        known.insert(base, at: 0)
        UserDefaults.standard.set(Array(known.prefix(4)), forKey: knownKey)
    }

    // 100.64.0.0/10 and *.ts.net
    static func isTailscale(_ host: String) -> Bool {
        if host.hasSuffix(".ts.net") { return true }
        let p = host.split(separator: ".").compactMap { Int($0) }
        return p.count == 4 && p[0] == 100 && (64...127).contains(p[1])
    }

    // the home network: *.local, a name without dots, 10.x, 172.16-31.x, 192.168.x, 169.254.x
    static func isLocal(_ host: String) -> Bool {
        if host.hasSuffix(".local") || !host.contains(".") { return true }
        let p = host.split(separator: ".").compactMap { Int($0) }
        guard p.count == 4 else { return false }
        return p[0] == 10 || (p[0] == 172 && (16...31).contains(p[1])) || (p[0] == 192 && p[1] == 168) || (p[0] == 169 && p[1] == 254)
    }

    // ---- moving in (once, on the first start after an app from before 0.17): that app ran Sour Player from
    // Hermes Music's /app/ page, so its settings and login sit in that address's page storage, which this page
    // can't see. A hidden web view opened "at" each address the app used (nothing is loaded from the network)
    // reads them out; the page takes over what it doesn't have yet (ios-welcome.tsx).

    private var mover: SourStorageReader?

    @objc func legacyData(_ call: CAPPluginCall) {
        let defaults = UserDefaults.standard
        defaults.set(true, forKey: SourMediaPlugin.movedKey)
        var origins: [String] = []
        let bases = [SourMediaPlugin.legacyBase()].compactMap { $0 } + (defaults.stringArray(forKey: SourMediaPlugin.knownKey) ?? [])
        for base in bases {
            let origin = base.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            guard let c = URLComponents(string: origin), c.scheme == "http" || c.scheme == "https", c.host != nil,
                  !origins.contains(origin) else { continue }
            origins.append(origin)
        }
        guard !origins.isEmpty else {
            call.resolve(["pages": []])
            return
        }
        DispatchQueue.main.async {
            let reader = SourStorageReader(origins: Array(origins.prefix(4)), host: self.bridge?.viewController?.view) { [weak self] pages in
                self?.mover = nil
                call.resolve(["pages": pages])
            }
            self.mover = reader
            reader.start()
        }
    }

    // ---- the newest iPhone build Hermes Music (3.17.3+) knows of, for the page's "a newer app is out" line.
    // Asked from here: Hermes Music doesn't let pages from other addresses read that answer.
    @objc func newestApp(_ call: CAPPluginCall) {
        let base = call.getString("hermes", "").trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
        guard base.hasPrefix("http://") || base.hasPrefix("https://"), let url = URL(string: base + "/api/iphone.ipa?info=1") else {
            call.reject("No Hermes Music address")
            return
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 10
        request.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: request) { data, response, _ in
            guard let http = response as? HTTPURLResponse, http.statusCode == 200, let data = data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let version = json["version"] as? String, !version.isEmpty else {
                call.reject("Hermes Music didn't say")
                return
            }
            call.resolve(["version": version, "url": json["url"] as? String ?? "", "size": json["size"] as? Int ?? 0])
        }.resume()
    }

    @objc func downloadUpdate(_ call: CAPPluginCall) { call.reject("SideStore updates Sour Player on iPhone") }

    @objc func installUpdate(_ call: CAPPluginCall) { call.reject("SideStore updates Sour Player on iPhone") }
}

// registers the plugin (the storyboard's view controller is set to this class). The app always opens its own
// Sour Player (capacitor://localhost); before 0.17 it moved on to the saved Hermes Music's /app/ page here.
class SourBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(SourMediaPlugin())
        // the app is dark: no white flash behind the page while it loads, and nothing bounces past the edges
        let dark = UIColor(red: 16 / 255, green: 16 / 255, blue: 16 / 255, alpha: 1)
        view.backgroundColor = dark
        if let web = bridge?.webView {
            web.isOpaque = false
            web.backgroundColor = dark
            web.scrollView.backgroundColor = dark
            web.scrollView.bounces = false
        }
    }
}

// Reads the page storage of one address after another in a hidden web view (see legacyData): localStorage, and
// the two IndexedDB stores the app uses (idb-keyval's keyval-store/keyval: the queue and the Home background;
// sour-player/kv: the Sour Stage background). Pictures come out as base64 with their type, in the same
// { __sourBlob, type, name } form as 0.16.3's desktop handoff. The page is opened "at" the address from a
// string, so nothing has to answer there.
final class SourStorageReader: NSObject, WKNavigationDelegate {
    private let origins: [String]
    private let done: ([[String: Any]]) -> Void
    private weak var host: UIView?
    private var pages: [[String: Any]] = []
    private var index = -1
    private var web: WKWebView?
    private var loading: WKNavigation?
    private var timer: Timer?
    private var finished = false

    // an address whose blank page doesn't open in this long is skipped; reading its storage may take longer
    // (pictures turned into text)
    private static let openTimeout: TimeInterval = 8
    private static let readTimeout: TimeInterval = 45

    // (run as an async function: callAsyncJavaScript waits for it) -> [localStorage JSON, IndexedDB JSON]
    private static let script = #"""
    var MAX = 25 * 1024 * 1024;
    var local = {};
    try {
        for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            local[k] = localStorage.getItem(k);
        }
    } catch (e) {}
    function done(req) {
        return new Promise(function (resolve, reject) {
            req.onsuccess = function () { resolve(req.result); };
            req.onerror = function () { reject(req.error); };
        });
    }
    function base64(bytes) {
        var out = '';
        for (var j = 0; j < bytes.length; j += 0x8000) {
            out += String.fromCharCode.apply(null, bytes.subarray(j, j + 0x8000));
        }
        return btoa(out);
    }
    async function pack(v) {
        if (v instanceof Blob) {
            if (v.size > MAX) return undefined;
            var blob = { __sourBlob: base64(new Uint8Array(await v.arrayBuffer())), type: v.type };
            if (v instanceof File) blob.name = v.name;
            return blob;
        }
        if (v instanceof ArrayBuffer) return { __sourBytes: base64(new Uint8Array(v)) };
        if (ArrayBuffer.isView(v)) return { __sourBytes: base64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
        if (v instanceof Date) return { __sourDate: v.toISOString() };
        if (Array.isArray(v)) {
            var list = [];
            for (var a = 0; a < v.length; a++) list.push(await pack(v[a]));
            return list;
        }
        if (v && typeof v === 'object') {
            var out = {};
            for (var key in v) {
                if (Object.prototype.hasOwnProperty.call(v, key)) {
                    var packed = await pack(v[key]);
                    if (packed !== undefined) out[key] = packed;
                }
            }
            return out;
        }
        if (typeof v === 'string' && v.length > MAX) return undefined;
        return v;
    }
    async function readStore(db, store) {
        // a database that isn't there is never made (the open is called off before it would be)
        var open = indexedDB.open(db);
        open.onupgradeneeded = function () { open.transaction.abort(); };
        var conn;
        try { conn = await done(open); } catch (e) { return null; }
        try {
            if (!conn.objectStoreNames.contains(store)) return null;
            var os = conn.transaction(store).objectStore(store);
            var both = await Promise.all([done(os.getAllKeys()), done(os.getAll())]);
            var records = {};
            for (var r = 0; r < both[0].length; r++) {
                if (typeof both[0][r] !== 'string') continue;
                var value = await pack(both[1][r]);
                if (value !== undefined) records[both[0][r]] = value;
            }
            return records;
        } finally {
            conn.close();
        }
    }
    var indexed = {};
    var stores = [['keyval-store', 'keyval'], ['sour-player', 'kv']];
    for (var s = 0; s < stores.length; s++) {
        try {
            var records = await readStore(stores[s][0], stores[s][1]);
            if (records && Object.keys(records).length) indexed[stores[s][0] + '/' + stores[s][1]] = records;
        } catch (e) {}
    }
    return [JSON.stringify(local), JSON.stringify(indexed)];
    """#

    init(origins: [String], host: UIView?, done: @escaping ([[String: Any]]) -> Void) {
        self.origins = origins
        self.host = host
        self.done = done
    }

    func start() {
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 2, height: 2), configuration: WKWebViewConfiguration())
        web.isHidden = true
        web.navigationDelegate = self
        host?.addSubview(web)
        self.web = web
        next()
    }

    // an address that takes too long is skipped
    private func skip(after seconds: TimeInterval) {
        timer?.invalidate()
        let current = index
        timer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            guard let self = self, self.index == current else { return }
            self.next()
        }
    }

    private func next() {
        timer?.invalidate()
        index += 1
        guard !finished, index < origins.count, let web = web, let base = URL(string: origins[index] + "/app/") else {
            finish()
            return
        }
        skip(after: SourStorageReader.openTimeout)
        loading = web.loadHTMLString("<!doctype html><meta charset=\"utf-8\"><title>Sour Player</title>", baseURL: base)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard navigation == loading else { return }
        let current = index
        skip(after: SourStorageReader.readTimeout)
        webView.callAsyncJavaScript(SourStorageReader.script, arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self = self, self.index == current, !self.finished else { return }
            if case .success(let value) = result, let parts = value as? [Any], let items = parts.first as? String,
               !items.isEmpty, items != "{}" {
                let indexed = parts.count > 1 ? parts[1] as? String ?? "{}" : "{}"
                self.pages.append(["origin": self.origins[current], "items": items, "indexed": indexed])
            }
            self.next()
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if navigation == loading { next() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if navigation == loading { next() }
    }

    private func finish() {
        guard !finished else { return }
        finished = true
        timer?.invalidate()
        timer = nil
        web?.navigationDelegate = nil
        web?.removeFromSuperview()
        web = nil
        done(pages)
    }
}

// ---- (0.17) the vault: the login kept outside the web page (src/renderer/auth/vault.ts) ----
// The page's own storage can be cleared by iOS (and before 0.17 it was per Hermes Music address: home Wi-Fi
// and Tailscale were two different pages to WebKit); the Keychain isn't. Items are this app's only, readable once the phone was unlocked after
// it started, and never copied to another phone or a backup (ThisDeviceOnly). Re-signing the app with another
// Apple ID (SideStore) makes them unreadable: one more login then.
extension SourMediaPlugin {
    static let vaultService = "sour-apps"

    private static func vaultQuery(_ key: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: vaultService,
            kSecAttrAccount as String: key,
        ]
    }

    private static func vaultKeyOk(_ key: String) -> Bool { !key.isEmpty && key.count <= 120 }

    @objc func vaultGet(_ call: CAPPluginCall) {
        let key = call.getString("key", "")
        guard SourMediaPlugin.vaultKeyOk(key) else {
            call.resolve(["value": NSNull()])
            return
        }
        var query = SourMediaPlugin.vaultQuery(key)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecSuccess, let data = found as? Data, let text = String(data: data, encoding: .utf8) {
            call.resolve(["value": text])
        } else {
            call.resolve(["value": NSNull()])
        }
    }

    @objc func vaultSet(_ call: CAPPluginCall) {
        let key = call.getString("key", "")
        guard SourMediaPlugin.vaultKeyOk(key), let value = call.getString("value"), value.count <= 8000,
              let data = value.data(using: .utf8) else {
            call.reject("That can't be kept")
            return
        }
        let query = SourMediaPlugin.vaultQuery(key)
        let change: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(query as CFDictionary, change as CFDictionary)
        if status == errSecItemNotFound {
            let add = query.merging(change) { _, new in new }
            status = SecItemAdd(add as CFDictionary, nil)
        }
        if status == errSecSuccess {
            call.resolve()
        } else {
            call.reject("Couldn't keep it on this iPhone (\(status))")
        }
    }

    @objc func vaultRemove(_ call: CAPPluginCall) {
        let key = call.getString("key", "")
        if SourMediaPlugin.vaultKeyOk(key) {
            _ = SecItemDelete(SourMediaPlugin.vaultQuery(key) as CFDictionary)
        }
        call.resolve()
    }
}
