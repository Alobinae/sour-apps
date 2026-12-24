import { invoke } from '@tauri-apps/api/core';
import { fetch } from '@tauri-apps/plugin-http';

import { desktopInfo } from './desktop-info';

import {
    isNewerVersion,
    isOpenFor,
    opensForEveryone,
    pickRelease,
    releaseOpensAt,
    type RingRelease,
    sameLine,
    type UpdateRing,
} from '/@/shared/update-rings';

// Updates for the Tauri desktop app (the Electron app's src/main/hermes-updater.ts, with the ring choice kept
// here in the page as on Android). GitHub's list of releases says which release this person may take
// (shared/update-rings: admins at once, everyone else from the Saturday after); the Rust side then checks that
// release's update file, downloads it in the background and installs it when the page asks.
//
// Release layout (docs/release-desktop.md): tags v<version> (or sour-player-v<version>, as Sour Apps holds more
// than one app), each with the update file for Sour Player (sour-player.json) and one for Citrus Player
// (citrus-player.json), in Tauri's latest.json format and signed with the key in tauri.conf.json.
export const UPDATE_REPO = 'Alobinae/sour-apps';
const RELEASES = `https://api.github.com/repos/${UPDATE_REPO}/releases?per_page=30`;
const TAG = /^(sour-player-)?v\d/;
const FAILURES = 'sour_update_failures';

const manifestName = () => (desktopInfo().citrusBuild ? 'citrus-player.json' : 'sour-player.json');

interface Release extends RingRelease {
    assets: { browser_download_url: string; name: string }[];
    prerelease?: boolean;
}

let waiting: null | { opensAt: number; version: string } = null;
let checking = false;
let again = 0;

const setting = (property: string) => invoke<unknown>('settings_get', { property });
const setSetting = (property: string, value: unknown) =>
    invoke('settings_set', { property, value }).catch(() => undefined);

const ring = async (): Promise<UpdateRing> =>
    (await setting('sour_update_ring')) === 'admin' ? 'admin' : 'everyone';
const failures = async () => Number(await setting(FAILURES)) || 0;

// the Rust side downloads it (answers the version it took, or null when nothing is newer)
const take = (url: string) => invoke<null | string>('update_check', { url });

// GitHub's list of releases: the newest one this person may take
const ringCheck = async () => {
    const res = await fetch(RELEASES, { headers: { accept: 'application/vnd.github+json' } });
    if (!res.ok) {
        throw new Error(`GitHub answered ${res.status}`);
    }
    const all = (await res.json()) as Release[];
    if (!Array.isArray(all)) {
        throw new Error('GitHub sent no list');
    }
    const file = manifestName();
    const mine = all.filter(
        (r) => TAG.test(r.tag_name) && !r.prerelease && r.assets?.some((a) => a.name === file),
    );
    const current = desktopInfo().version;
    const who = await ring();
    const target = pickRelease(mine, who, Date.now(), current);
    const newest = pickRelease(mine, 'admin');
    waiting =
        newest && newest !== target && isNewerVersion(newest.tag_name, current)
            ? {
                  opensAt: releaseOpensAt(newest, mine, current),
                  version: newest.tag_name.replace(/^(sour-player-)?v/, ''),
              }
            : null;
    if (!target || !isNewerVersion(target.tag_name, current)) {
        return;
    }
    const asset = target.assets.find((a) => a.name === file);
    if (asset) {
        await take(asset.browser_download_url);
    }
};

// when GitHub's list keeps failing (it allows 60 asks an hour per address): the newest release's own
// update file, held to the same rule by its date
const plainCheck = async () => {
    const url = `https://github.com/${UPDATE_REPO}/releases/latest/download/${manifestName()}`;
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`GitHub answered ${res.status}`);
    }
    const manifest = (await res.json()) as { pub_date?: string; version?: string };
    const version = manifest.version ?? '';
    const current = desktopInfo().version;
    if (!version || !isNewerVersion(version, current)) {
        return;
    }
    if (isOpenFor(await ring(), manifest.pub_date ?? '') || sameLine(version, current)) {
        waiting = null;
        await take(url);
    } else {
        waiting = { opensAt: opensForEveryone(manifest.pub_date ?? ''), version };
    }
};

const check = async () => {
    if (checking || (await invoke('update_state').catch(() => null))) {
        return;
    }
    checking = true;
    const plain = (await failures()) >= 3;
    try {
        if (plain) {
            await plainCheck();
        } else {
            await ringCheck();
        }
        await setSetting(FAILURES, 0);
    } catch (error) {
        // the plain way failing as well (the newest release of Sour Apps can be another app's, without this
        // app's update file): GitHub's list again next time
        await setSetting(FAILURES, plain ? 0 : (await failures()) + 1);
        console.warn('[desktop] checking for updates did not work', error);
        // a download that broke off: tried again in a few minutes
        window.clearTimeout(again);
        again = window.setTimeout(() => void check(), 3 * 60 * 1000);
    } finally {
        checking = false;
    }
};

export const updateWaiting = () => waiting;

// window.api.ipc.send('sour-update-ring', 'admin' | 'everyone'): kept for the next start
export const setUpdateRing = async (value: string) => {
    const next: UpdateRing = value === 'admin' ? 'admin' : 'everyone';
    if ((await setting('sour_update_ring')) === next) {
        return;
    }
    await setSetting('sour_update_ring', next);
    if (next === 'admin') {
        void check();
    }
};

export const startUpdates = async () => {
    const info = desktopInfo();
    if (info.smoke || (await setting('disable_auto_updates')) === true) {
        return;
    }
    window.setTimeout(() => void check(), 15 * 1000);
    window.setInterval(() => void check(), 30 * 60 * 1000);
};
