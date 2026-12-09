import { invoke } from '@tauri-apps/api/core';
import { getCurrent as linksAtStart, onOpenUrl } from '@tauri-apps/plugin-deep-link';
import { openUrl } from '@tauri-apps/plugin-opener';
import { createStore, get as idbGet } from 'idb-keyval';

import { bus, startBus } from './bus';
import { desktopInfo } from './desktop-info';
import { startUpdates } from './desktop-updates';
import { startDragAreas } from './drag';
import isDesktop from './is-desktop';
import { heldShortcuts, setMediaKeys } from './shortcuts';
import { tauriApi } from './tauri-api';
import { sourVault } from './vault';

// Runs before the app (tauri.vite.config.ts puts it ahead of main.tsx): gives the page the desktop app's
// window.api and window.sourVault, window dragging, links that open in the browser, the app's own links
// (sourplayer://), media keys, updates, and the CI start-up check.

const info = desktopInfo();

// DLNA speakers are not in the Tauri app yet: a saved choice of them plays through the browser engine instead
// (before the settings store reads it). A saved MPV choice stays (the engine falls back by itself without mpv).
const SETTINGS_KEY = 'store_settings';
const keepBrowserEngine = () => {
    try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        if (!raw) {
            return;
        }
        const saved = JSON.parse(raw) as { state?: { playback?: { type?: string } } };
        const playback = saved.state?.playback;
        if (playback && playback.type === 'dlna') {
            playback.type = 'web';
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(saved));
        }
    } catch {
        // a damaged saved state is the settings store's to deal with
    }
};

// http(s) links leave the app for the browser, as in the Electron app
const isOutside = (href: string) => {
    try {
        const url = new URL(href, location.href);
        return /^https?:$/.test(url.protocol) && url.origin !== location.origin;
    } catch {
        return false;
    }
};

const openOutside = (href: string) =>
    openUrl(new URL(href, location.href).href).catch((error) =>
        console.warn('[desktop] could not open the link', error),
    );

const startLinks = () => {
    document.addEventListener('click', (event) => {
        if (event.defaultPrevented || event.button !== 0) {
            return;
        }
        const anchor = (event.target as Element | null)?.closest?.('a[href]');
        const href = anchor?.getAttribute('href');
        if (!href || !isOutside(href)) {
            return;
        }
        event.preventDefault();
        void openOutside(href);
    });
    const open = window.open.bind(window);
    window.open = (url?: string | URL, target?: string, features?: string) => {
        const href = url === undefined ? '' : String(url);
        if (href && isOutside(href)) {
            void openOutside(href);
            return null;
        }
        return open(url, target, features);
    };
};

// sourplayer://listen/<friend> (Citrus Player: citrusplayer://...). The page knows the sourplayer:// form.
let lastLink = '';
let lastAt = 0;
const openLink = (link: unknown) => {
    if (typeof link !== 'string') {
        return;
    }
    const normalized = link.replace(/^citrusplayer:\/\//i, 'sourplayer://');
    if (!/^sourplayer:\/\//i.test(normalized)) {
        return;
    }
    // the same link can come twice (the second start of the app and the link plugin)
    const now = Date.now();
    if (normalized === lastLink && now - lastAt < 3000) {
        return;
    }
    lastLink = normalized;
    lastAt = now;
    bus.emitHeld('sour-open-url', normalized);
};

const startDeepLinks = () => {
    bus.on('sour-deep-link', (_event, link) => openLink(link));
    linksAtStart()
        .then((links) => links?.forEach(openLink))
        .catch(() => undefined);
    onOpenUrl((links) => links.forEach(openLink)).catch(() => undefined);
};

const dragAreaCount = () =>
    Array.from(document.querySelectorAll('body *')).filter((el) => {
        const own = getComputedStyle(el).getPropertyValue('--sour-drag').trim();
        const parent = el.parentElement
            ? getComputedStyle(el.parentElement).getPropertyValue('--sour-drag').trim()
            : '';
        return own === 'drag' && parent !== 'drag';
    }).length;

// React has drawn the app
const mounted = () =>
    Array.from(document.getElementById('root')?.children ?? []).some(
        (el) => el.tagName !== 'SCRIPT',
    );

// A good start: the app drawn and still up half a minute later. After the first one with the Electron app's
// data, the old app can go (src-tauri/src/legacy.rs decides; nothing happens on later starts).
const startLegacyDone = () => {
    const wait = window.setInterval(() => {
        if (mounted()) {
            window.clearInterval(wait);
            window.setTimeout(() => void invoke('legacy_done').catch(() => undefined), 30 * 1000);
        }
    }, 1000);
};

// CI's start-up check with an old app's handoff file (.github/workflows/tauri.yml writes these keys): what came
// over. Null on a start that brought nothing over.
const legacyCheck = async () => {
    const marker = await invoke<null | Record<string, unknown>>('legacy_state').catch(() => null);
    if (!marker) {
        return null;
    }
    const sour = createStore('sour-player', 'kv');
    const picture = await idbGet<unknown>('ci-picture', sour).catch(() => undefined);
    const date = await idbGet<unknown>('ci-date', sour).catch(() => undefined);
    const bytes = await idbGet<unknown>('ci-bytes').catch(() => undefined);
    // the old app's saved password, now in the vault: only whether it is the one CI saved, never the password
    const expected = localStorage.getItem('sour_ci_password');
    const saved = await sourVault.get('pw:ci-server').catch(() => null);
    return {
        bytes: bytes instanceof Uint8Array ? Array.from(bytes) : String(bytes),
        date: date instanceof Date ? date.toISOString() : String(date),
        localStorage: localStorage.getItem('sour_ci_probe'),
        marker,
        password: expected === null ? null : saved === expected,
        picture:
            picture instanceof File
                ? { name: picture.name, text: await picture.text(), type: picture.type }
                : String(picture),
    };
};

// CI (SOUR_SMOKE=1): once React has drawn the app, report what the page sees and let the app close
const startSmokeCheck = () => {
    const errors: string[] = [];
    window.addEventListener('error', (e) => errors.push(String(e.message)));
    window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
    const started = Date.now();
    const report = async () => {
        const api = window.api;
        const barStyle = await api.localSettings.get('window_window_bar_style').catch(() => null);
        const lyrics = await invoke('settings_get', { property: 'lyrics' }).catch(() => null);
        await new Promise((resolve) => setTimeout(resolve, 3000));
        // the http plugin and its allowed addresses, through the lyrics search (lrclib.net, NetEase)
        const lyricsSearch = await Promise.race([
            api.lyrics
                .searchRemoteLyrics({ artist: 'Rick Astley', name: 'Never Gonna Give You Up' })
                .then((found) =>
                    Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.length])),
                )
                .catch((error) => `failed: ${String(error)}`),
            new Promise((resolve) => setTimeout(() => resolve('no answer in 15 s'), 15000)),
        ]);
        await invoke('smoke_ready', {
            report: {
                apiParts: Object.keys(api).sort(),
                desktopClass: document.documentElement.classList.contains('sour-desktop-app'),
                // window drag areas the page has (the --sour-drag copies of -webkit-app-region)
                dragAreas: dragAreaCount(),
                errors: errors.slice(0, 10),
                isDesktop: isDesktop(),
                legacy: await legacyCheck().catch((error) => `failed: ${String(error)}`),
                lyricsSearch,
                lyricsSources: lyrics,
                mountMs: Date.now() - started,
                platform: info.platform,
                shortcuts: await heldShortcuts(),
                textSample: (document.body.innerText || '').slice(0, 200),
                title: document.title,
                url: location.href,
                vault: await sourVault.available(),
                version: info.version,
                windowBarStyle: barStyle,
            },
        });
    };
    const wait = window.setInterval(() => {
        if (mounted()) {
            window.clearInterval(wait);
            report().catch((error) => console.error('[desktop] smoke report', error));
        }
    }, 500);
};

if (isDesktop()) {
    keepBrowserEngine();
    window.api = tauriApi;
    (window as unknown as { sourVault: typeof sourVault }).sourVault = sourVault;
    document.documentElement.classList.add('sour-tauri');
    startBus().catch((error) => console.error('[desktop] messages from the app', error));
    startDragAreas();
    startLinks();
    startDeepLinks();
    void setMediaKeys(true);
    if (info.smoke) {
        startSmokeCheck();
    } else {
        void startUpdates();
        startLegacyDone();
    }
}
