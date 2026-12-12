// Writes a desktop update file (Tauri's latest.json format) for one app of a release: sour-player.json for
// Sour Player, citrus-player.json for Citrus Player. See docs/release-desktop.md.
//
//   node scripts/desktop-update-manifest.mjs --version 0.17.0 --out sour-player.json \
//       --windows <installer address> <installer .sig file> [--linux <AppImage address> <AppImage .sig file>] \
//       [--mac <.app.tar.gz address> <its .sig file>] \
//       [--notes "what's new"]
//
// The addresses are where the files will be on the release (GitHub's release download links). The .sig files
// are the signatures `tauri build` (with tauri.release.conf.json) or `tauri signer sign` wrote; only their
// text goes in, never the private key.
import { readFileSync, writeFileSync } from 'node:fs';

// (the Mac app is one file for Apple and Intel Macs)
const PLATFORMS = {
    '--linux': ['linux-x86_64'],
    '--mac': ['darwin-aarch64', 'darwin-x86_64'],
    '--windows': ['windows-x86_64'],
};

const args = process.argv.slice(2);
const manifest = { notes: '', platforms: {}, pub_date: new Date().toISOString(), version: '' };
let out = '';

for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--version') {
        manifest.version = String(args[(i += 1)] ?? '').replace(/^(sour-player-)?v/, '');
    } else if (arg === '--notes') {
        manifest.notes = String(args[(i += 1)] ?? '');
    } else if (arg === '--out') {
        out = String(args[(i += 1)] ?? '');
    } else if (arg in PLATFORMS) {
        const url = args[(i += 1)];
        const sigFile = args[(i += 1)];
        if (!url || !sigFile || !/^https:\/\//.test(url)) {
            throw new Error(`${arg} needs an https address and a .sig file`);
        }
        const signature = readFileSync(sigFile, 'utf8').trim();
        if (!signature) {
            throw new Error(`${sigFile} is empty`);
        }
        for (const platform of PLATFORMS[arg]) {
            manifest.platforms[platform] = { signature, url };
        }
    } else {
        throw new Error(`unknown argument ${arg}`);
    }
}

if (!/^\d+\.\d+\.\d+/.test(manifest.version)) {
    throw new Error('--version 1.2.3 is needed');
}
if (!out.endsWith('.json')) {
    throw new Error('--out sour-player.json (or citrus-player.json) is needed');
}
if (Object.keys(manifest.platforms).length === 0) {
    throw new Error('at least --windows <address> <.sig file> is needed');
}

writeFileSync(out, `${JSON.stringify(manifest, null, 4)}\n`);
console.log(`${out}: ${manifest.version} for ${Object.keys(manifest.platforms).join(', ')}`);
