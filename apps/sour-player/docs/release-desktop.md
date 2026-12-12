# Releasing the desktop app (Tauri, 0.17 on)

Updates install only when they are signed with the Sour Apps update key. Its public half is
`plugins.updater.pubkey` in `src-tauri/tauri.conf.json`. The private half,
`sour-tools/keys/sour-apps-updater.key` (no password), stays on the owner's PC:

- never commit, upload, paste or print it, and never put it in GitHub secrets. CI builds without it;
- give the tools the file's **path**, never what is inside it.

GitHub Actions ("Desktop app (Tauri)") builds unsigned installers on every push. `bundle.createUpdaterArtifacts`
stays `false` in `tauri.conf.json` so that keeps working. Signing happens on this PC at release time.

## The short way

`sour-tools/release.sh <version>` does all of this by itself: it takes the installers the "Desktop app (Tauri)"
run of the release commit built (Windows, Linux, Mac), renames them, and runs `sour-tools/prepare-desktop.sh`,
which signs each one on this PC and writes `sour-player.json` and `citrus-player.json`. `PREPARE=-` skips the
signing (then the apps of that release never update themselves). The rest of this page is what happens inside,
for doing it by hand.

Mac: the build is one app for Apple and Intel Macs, signed "ad hoc" (no paid Apple developer account). People
download the `.dmg` and the first time right-click the app and choose Open. Updates use
`<App>-mac-universal.app.tar.gz` (the update file lists it for `darwin-aarch64` and `darwin-x86_64`).

## 1. Build and sign

### a) Full local build (needs Rust and the MSVC build tools on this PC)

```bash
cd apps/sour-player
export TAURI_SIGNING_PRIVATE_KEY="$HOME/Desktop/sour-tools/keys/sour-apps-updater.key"   # the path
pnpm tauri build --bundles nsis --config src-tauri/tauri.release.conf.json
mv src-tauri/target/release/bundle/nsis/*-setup.exe* ../../desktop-release/
SOUR_CITRUS=1 pnpm tauri build --bundles nsis \
    --config src-tauri/tauri.citrus.conf.json --config src-tauri/tauri.release.conf.json
mv src-tauri/target/release/bundle/nsis/*-setup.exe* ../../desktop-release/
unset TAURI_SIGNING_PRIVATE_KEY
```

`tauri.release.conf.json` only turns `createUpdaterArtifacts` on. Each build then leaves
`<Product>_<version>_x64-setup.exe` plus its signature `<Product>_<version>_x64-setup.exe.sig` in
`src-tauri/target/release/bundle/nsis/`.

### b) No Rust here: sign the installers CI built

Download the `desktop-Windows` artifact from the CI run of the release commit. It holds the same NSIS
installers. Then sign each one:

```bash
KEY="$HOME/Desktop/sour-tools/keys/sour-apps-updater.key"
pnpm tauri signer sign -f "$KEY" --app-version 0.17.0 "Sour Player_0.17.0_x64-setup.exe"
pnpm tauri signer sign -f "$KEY" --app-version 0.17.0 "Citrus Player_0.17.0_x64-setup.exe"
```

Each command writes `<installer>.sig` next to the installer. A signature covers only the file's bytes, so you can
rename the file after signing.

## 2. Name the files and write the update files

GitHub swaps spaces in asset names for dots, so rename the installers first, for example
`Sour-Player-Setup-0.17.0.exe` and `Citrus-Player-Setup-0.17.0.exe`. Rename the `.sig` files to match. Then write
one update file per app. The addresses must be the exact download links the files will have on the release:

```bash
BASE=https://github.com/Alobinae/sour-apps/releases/download/sour-player-v0.17.0
node scripts/desktop-update-manifest.mjs --version 0.17.0 --out sour-player.json \
    --windows "$BASE/Sour-Player-Setup-0.17.0.exe" Sour-Player-Setup-0.17.0.exe.sig
node scripts/desktop-update-manifest.mjs --version 0.17.0 --out citrus-player.json \
    --windows "$BASE/Citrus-Player-Setup-0.17.0.exe" Citrus-Player-Setup-0.17.0.exe.sig
```

These are Tauri's `latest.json` format: `version`, `pub_date`, `notes` and `platforms["windows-x86_64"]` =
`{ url, signature }`. For a Linux AppImage, add `--linux <AppImage address> <AppImage .sig>`.

## 3. Upload

Make a release in `Alobinae/sour-apps` with the tag `sour-player-v<version>` (or `v<version>`). Publish it as
a normal release, not a pre-release, and upload:

| file                                                  | what for                                     |
| ----------------------------------------------------- | -------------------------------------------- |
| `Sour-Player-Setup-<v>.exe`, `Citrus-Player-Setup-<v>.exe` | the installers (new installs and updates)    |
| their `.sig` files                                    | the signatures, kept for checking by hand    |
| `sour-player.json`, `citrus-player.json`              | the update files the apps look for           |

The app (`src/renderer/platform/desktop-updates.ts`) reads GitHub's list of releases and takes the newest one
with its own update file that its update ring allows (admins at once, everyone else from the Saturday after).
The ring is worked out from the release's publish date. The Rust side (`src-tauri/src/updater.rs`) then checks
that file, verifies the signature, downloads the installer and runs it quietly (`/S /R`).

Moving 0.16.3 (Electron) users onto 0.17 goes through the Electron app's own update feed. That is not covered
here. The new installer and the first start take it from there (`src-tauri/windows/hooks.nsh`,
`src-tauri/src/legacy.rs`).
