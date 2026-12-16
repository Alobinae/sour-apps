import type { QueueSong, Song } from '/@/shared/types/domain-types';

import isElectron from 'is-electron';
import { create } from 'zustand';

import { api } from '/@/renderer/api';
import { isIosApp, isNativeApp, sourMedia } from '/@/renderer/features/sour/mobile/android';
import { usePhoneStore } from '/@/renderer/features/sour/mobile/phone-store';
import { useAuthStore } from '/@/renderer/store/auth.store';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { SongListSort, SortOrder } from '/@/shared/types/domain-types';
import { PlayerType } from '/@/shared/types/types';

// Offline listening: what you pick (playlists, albums, single songs, and your favourites if you switch that
// on) is saved on the phone, and the player uses the saved copy instead of streaming whenever there is one.
// The Android app keeps them as files; the web app (Hermes Music's /app/, the iPhone app) keeps them in the
// browser's storage. Each saved song remembers why it's there, so it leaves when the last reason goes.

// the web app served by Hermes Music (Safari > Add to Home Screen on an iPhone)
export const isWebApp = () => !isNativeApp() && window.location.pathname.startsWith('/app/');
// the desktop app keeps offline songs in its own browser storage too (played by the built-in player)
const isDesktop = () => !isNativeApp() && isElectron();
const webPlayer = () => useSettingsStore.getState().playback.type === PlayerType.WEB;
export const offlineAvailable = () => isNativeApp() || isWebApp() || isDesktop();
// phones and the web app: "Download" saves into the app (on the computer it saves a file)
export const phoneOffline = () => isNativeApp() || isWebApp() || isIosApp();
// browser storage: the web app, and the iPhone app (before 0.17 it ran from Hermes over http, where the
// app's own files couldn't be played; since then its page is capacitor://localhost)
const inBrowserStore = () => isWebApp() || isIosApp() || isDesktop();

const CACHE = 'sour-offline';
// The browser keeps a copy under an http(s) address only (WebKit turns down anything else: "Request url is
// not HTTP/HTTPS"). A page on http(s) names them after itself, as always; the iPhone app's own page
// (capacitor://localhost) uses an address nothing ever asks the network for.
const KEY_BASE =
    typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)
        ? ''
        : 'https://sour-offline.invalid';
const cacheKey = (id: string) => `${KEY_BASE}/app/__offline/${encodeURIComponent(id)}`;
// song id -> a blob: link to its saved copy. (0.17.3) Made only for the songs about to play, a few at a time:
// reading every saved song into memory at the start froze the app for a moment per song and kept them all in
// memory (hundreds of MB with many downloads).
const webUrls = new Map<string, string>();
// a link let go is freed once no player uses it any more (a song still playing keeps its link)
const releaseLater = (link: string) => {
    window.setTimeout(() => {
        const inUse = Array.from(document.querySelectorAll('audio, video')).some(
            (el) =>
                (el as HTMLMediaElement).currentSrc === link ||
                (el as HTMLMediaElement).src === link,
        );
        if (inUse) releaseLater(link);
        else URL.revokeObjectURL(link);
    }, 60_000);
};
// songs whose copy is in browser storage (looked up at the start without reading the copies)
const savedCopies = new Set<string>();

// why a song is on the phone
const ALBUM = 'album:';
const SONG = 'song';
const FAV = 'fav';

// (0.17) whether the saved copies in browser storage were looked up since the app started. Until then a saved
// song has no address in the player: it waits for its copy instead of asking the music server (after a start
// without the server, the song left in the player kept the server's address and asked a server that wasn't
// there, though its copy was on the phone).
// `found` counts the songs looked up on their own (lookUpCopy), so the player asks again.
export const useWebOfflineLoaded = create<{ found: number; loaded: boolean }>(() => ({
    found: 0,
    loaded: false,
}));
let lookingUp: null | Promise<void> = null;
// songs whose copy was looked up on their own (the one about to play doesn't wait for the whole list)
const lookedUp = new Set<string>();
// the links kept at once; the oldest is let go (never the one playing: it's the newest or the one before)
const KEEP_LINKS = 6;
const keepLink = (id: string, link: string) => {
    webUrls.delete(id);
    webUrls.set(id, link);
    while (webUrls.size > KEEP_LINKS) {
        const [oldId, oldLink] = webUrls.entries().next().value as [string, string];
        webUrls.delete(oldId);
        lookedUp.delete(oldId);
        releaseLater(oldLink);
    }
};

// a song saved in browser storage whose copy isn't looked up yet (the first moments after a start)
const copyPending = (id: string) =>
    (useWebOfflineLoaded.getState().loaded ? savedCopies.has(id) : true) &&
    inBrowserStore() &&
    !(isDesktop() && !webPlayer()) &&
    'caches' in window &&
    !webUrls.has(id) &&
    !lookedUp.has(id) &&
    !!usePhoneStore.getState().offline[id];

// The saved copy the player gives a song: its address, undefined when there is none, or null while a saved
// song's copy is still being looked up (the player waits for it then; loadWebOffline). `looked` is
// useWebOfflineLoaded's, passed in so the hooks read it again once the copies are looked up.
export const playerCopy = (
    song: null | QueueSong | undefined,
    looked: boolean,
    // useWebOfflineLoaded's `found`: only so a hook's memo runs this again when a copy was found
    found = 0,
): null | string | undefined => {
    void found;
    void looked;
    const url = offlineUrl(song);
    if (url || !song) return url;
    // (0.17.3) a saved copy is read when its song is about to play, after the start too
    return copyPending(song.id) ? null : undefined;
};

// one song's copy, right away (the song about to play): a phone with hundreds of saved songs doesn't make
// it wait until every copy was read. A copy that isn't there is left for loadWebOffline to take off the list.
const readingNow = new Map<string, Promise<void>>();
export const lookUpCopy = (id: string): Promise<void> => {
    if (!copyPending(id)) return Promise.resolve();
    // asked twice at once (the player and the next-song player): one read
    let reading = readingNow.get(id);
    if (!reading) {
        reading = readCopy(id).finally(() => readingNow.delete(id));
        readingNow.set(id, reading);
    }
    return reading;
};

const readCopy = async (id: string): Promise<void> => {
    try {
        const hit = await (await caches.open(CACHE)).match(cacheKey(id));
        if (hit && !webUrls.has(id)) {
            savedCopies.add(id);
            const blob = await hit.blob();
            // (removed while it was being read: no link)
            if (!webUrls.has(id) && savedCopies.has(id)) keepLink(id, URL.createObjectURL(blob));
        } else if (!hit) savedCopies.delete(id);
    } catch {
        // can't read it now: the song streams as usual
    } finally {
        lookedUp.add(id);
        useWebOfflineLoaded.setState((s) => ({ found: s.found + 1 }));
    }
};

// (looks up each saved song once; asked again while it runs, it's the same look-up)
export const loadWebOffline = (): Promise<void> => {
    lookingUp ??= lookUpWebOffline().finally(() => {
        lookingUp = null;
        useWebOfflineLoaded.setState({ loaded: true });
    });
    return lookingUp;
};

const lookUpWebOffline = async () => {
    if (!inBrowserStore() || !('caches' in window)) return;
    navigator.storage?.persist?.().catch(() => false); // ask the browser not to clear them
    let cache: Cache;
    try {
        cache = await caches.open(CACHE);
    } catch {
        return; // can't look: the list stays as it is
    }
    const missing: string[] = [];
    for (const id of Object.keys(usePhoneStore.getState().offline)) {
        if (webUrls.has(id)) continue;
        try {
            // only whether it's there: the copy itself is read when the song is about to play (lookUpCopy)
            const hit = await cache.match(cacheKey(id));
            if (hit) savedCopies.add(id);
            else missing.push(id);
        } catch {
            // that one couldn't be read now: try again at the next start
        }
    }
    // listed as saved but the copy is gone (iOS cleared the storage, or the list came from an older app):
    // off the list, so syncOffline downloads it again instead of counting it as there
    if (missing.length) {
        usePhoneStore.setState((s) => {
            const offline = { ...s.offline };
            for (const id of missing) {
                if (!webUrls.has(id)) delete offline[id];
            }
            return { offline };
        });
    }
};

const saveCopy = async (
    song: Song,
    url: string,
): Promise<null | { path: string; size: number }> => {
    if (!inBrowserStore()) {
        const ext = (song.container || 'mp3').toLowerCase();
        return sourMedia('saveOffline', { ext, id: song.id, url }).catch(() => null);
    }
    try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const blob = await res.blob();
        const cache = await caches.open(CACHE);
        await cache.put(
            cacheKey(song.id),
            new Response(blob, { headers: { 'content-type': blob.type || 'audio/mpeg' } }),
        );
        savedCopies.add(song.id);
        return { path: song.id, size: blob.size };
    } catch {
        return null; // offline, or the phone is out of space
    }
};

const removeCopy = async (id: string) => {
    if (!inBrowserStore()) return sourMedia('removeOffline', { id }).catch(() => undefined);
    const link = webUrls.get(id);
    if (link) URL.revokeObjectURL(link);
    webUrls.delete(id);
    savedCopies.delete(id);
    lookedUp.delete(id);
    if ('caches' in window) await (await caches.open(CACHE)).delete(cacheKey(id));
    return undefined;
};

const fileUrl = (path: string) => {
    const cap = (window as any).Capacitor;
    return cap?.convertFileSrc ? cap.convertFileSrc(`file://${path}`) : `file://${path}`;
};

// the saved copy of a song, if there is one (used by the player for every song it plays)
export const offlineUrl = (song?: null | QueueSong | { id: string }): string | undefined => {
    if (!song) return undefined;
    if (isDesktop() && !webPlayer()) return undefined; // the other player can't play the saved copies
    if (inBrowserStore()) return webUrls.get(song.id);
    if (!isNativeApp()) return undefined;
    const saved = usePhoneStore.getState().offline[song.id];
    return saved ? fileUrl(saved.path) : undefined;
};

export const offlineBytes = () =>
    Object.values(usePhoneStore.getState().offline).reduce((n, s) => n + (s.size || 0), 0);

let running = false;
let again = false;
let progress: (text: string) => void = () => undefined;
export const onOfflineProgress = (fn: (text: string) => void) => {
    progress = fn;
};

const onWifi = async () => {
    if (!isNativeApp()) {
        // browsers on iPhone don't tell; Android Chrome does
        const type = (navigator as any).connection?.type;
        return type !== 'cellular';
    }
    const net = await sourMedia('network').catch(() => ({ type: 'wifi' }));
    return net.type === 'wifi';
};

// is this reason still wanted? (the user may switch things off while a download runs)
const stillWanted = (tag: string, songId: string) => {
    const s = usePhoneStore.getState();
    if (tag === SONG) return !!s.offlineSongs[songId];
    if (tag === FAV) return s.settings.offlineFavorites;
    if (tag.startsWith(ALBUM)) return !!s.offlineAlbums[tag.slice(ALBUM.length)];
    return !!s.offlinePlaylists[tag];
};

// takes a reason away from the saved songs (all of them, or one); a song with no reason left is deleted
const dropReasonNow = async (tag: string, onlyId?: string) => {
    const { offline } = usePhoneStore.getState();
    const keep: typeof offline = {};
    for (const [id, item] of Object.entries(offline)) {
        const reasons =
            onlyId && id !== onlyId ? item.playlists : item.playlists.filter((p) => p !== tag);
        if (reasons.length)
            keep[id] = reasons === item.playlists ? item : { ...item, playlists: reasons };
        else await removeCopy(id);
    }
    usePhoneStore.setState({ offline: keep });
};
// (0.16.2) One at a time: each run reads the list of saved songs, waits for the copies to go and writes the whole
// list back - two at once (two "keep offline" playlists deleted together) left songs listed as saved that had
// no copy any more
let dropping: Promise<unknown> = Promise.resolve();
const dropReason = (tag: string, onlyId?: string) => {
    const run = dropping.then(() => dropReasonNow(tag, onlyId));
    dropping = run.catch(() => undefined);
    return run;
};

// downloads whatever is wanted and missing (one at a time, respecting Wi-Fi only and the size limit), and
// clears out what isn't wanted any more
export const syncOffline = async () => {
    if (!offlineAvailable()) return;
    if (running) {
        again = true; // something changed meanwhile: go round once more after this
        return;
    }
    if (isDesktop() && (!webPlayer() || !('caches' in window))) {
        progress('Offline songs need the built-in player: Settings > Playback > Web');
        return;
    }
    running = true;
    try {
        const state = usePhoneStore.getState();
        const { offlineFavorites, offlineLimitMb, offlineWifiOnly } = state.settings;
        // everything that should be on the phone, and why
        const wanted = new Map<string, { song: Song; tags: Set<string> }>();
        let complete = true;
        const want = (songs: Song[], tag: string) => {
            for (const song of songs) {
                const w = wanted.get(song.id) ?? { song, tags: new Set<string>() };
                w.tags.add(tag);
                wanted.set(song.id, w);
            }
        };
        for (const [playlistId, serverId] of Object.entries(state.offlinePlaylists)) {
            const res = await api.controller
                .getPlaylistSongList({
                    apiClientProps: { serverId },
                    query: { id: playlistId },
                } as any)
                .catch(() => null);
            if (!res) complete = false;
            else want(((res as any).items ?? []) as Song[], playlistId);
        }
        for (const [albumId, serverId] of Object.entries(state.offlineAlbums)) {
            const album = await api.controller
                .getAlbumDetail({ apiClientProps: { serverId }, query: { id: albumId } } as any)
                .catch(() => null);
            if (!album) complete = false;
            else want(((album as any).songs ?? []) as Song[], ALBUM + albumId);
        }
        for (const { song } of Object.values(state.offlineSongs)) want([song], SONG);
        const serverId = useAuthStore.getState().currentServer?.id;
        if (offlineFavorites && serverId) {
            const res = await api.controller
                .getSongList({
                    apiClientProps: { serverId },
                    query: {
                        favorite: true,
                        limit: 5000,
                        sortBy: SongListSort.NAME,
                        sortOrder: SortOrder.ASC,
                        startIndex: 0,
                    },
                } as any)
                .catch(() => null);
            if (!res) complete = false;
            else want(((res as any).items ?? []) as Song[], FAV);
        }
        // the reasons each saved song has now (only when every list answered: being offline never deletes)
        if (complete) {
            const { offline } = usePhoneStore.getState();
            const keep: typeof offline = {};
            let changed = false;
            for (const [id, item] of Object.entries(offline)) {
                const w = wanted.get(id);
                if (!w) {
                    changed = true;
                    await removeCopy(id);
                } else if (
                    w.tags.size === item.playlists.length &&
                    item.playlists.every((t) => w.tags.has(t))
                ) {
                    keep[id] = item; // (0.17.3) same reasons: the same entry, so nothing is rewritten
                } else {
                    changed = true;
                    keep[id] = { ...item, playlists: [...w.tags] };
                }
            }
            // (0.17.3) only written when something changed: each write saves every saved song again
            if (changed) usePhoneStore.setState({ offline: keep });
        }
        if (
            offlineWifiOnly &&
            [...wanted.keys()].some((id) => !usePhoneStore.getState().offline[id])
        ) {
            if (!(await onWifi())) {
                progress('Waiting for Wi-Fi to download');
                return;
            }
        }
        let fetched = 0;
        // (0.17.3) the space used, worked out again only when the list changed in another way than our own
        // downloads (adding them up for every song was slow with many saved songs)
        let sized = usePhoneStore.getState().offline;
        let used = offlineBytes();
        for (const [id, w] of wanted) {
            const now = usePhoneStore.getState();
            const have = now.offline[id];
            const tags = [...w.tags].filter((t) => stillWanted(t, id));
            if (!tags.length) continue; // switched off meanwhile
            if (have) {
                const merged = [...new Set([...have.playlists, ...tags])];
                if (merged.length !== have.playlists.length)
                    usePhoneStore.setState((s) => ({
                        offline: { ...s.offline, [id]: { ...have, playlists: merged } },
                    }));
                continue;
            }
            if (usePhoneStore.getState().offline !== sized) {
                sized = usePhoneStore.getState().offline;
                used = offlineBytes();
            }
            if (used > offlineLimitMb * 1024 * 1024) {
                progress('Storage limit reached (change it in Offline)');
                return;
            }
            if (offlineWifiOnly && fetched % 10 === 0 && !(await onWifi())) {
                progress('Waiting for Wi-Fi to download');
                return;
            }
            progress(`Downloading ${w.song.name}`);
            // one song that can't be fetched (its server was removed from the app...) doesn't stop the rest
            let url: string;
            try {
                url = await api.controller.getStreamUrl({
                    apiClientProps: { serverId: w.song._serverId },
                    query: { id: w.song.id, transcode: false } as any,
                });
            } catch {
                continue;
            }
            const saved = await saveCopy(w.song, url);
            if (!saved) continue;
            fetched++;
            const before = usePhoneStore.getState().offline;
            usePhoneStore.setState((s) => ({
                offline: {
                    ...s.offline,
                    [id]: { path: saved.path, playlists: tags, size: saved.size, song: w.song },
                },
            }));
            if (before === sized) {
                sized = usePhoneStore.getState().offline;
                used += saved.size - (before[id]?.size || 0);
            }
        }
        progress(wanted.size ? 'Everything is downloaded' : '');
    } finally {
        running = false;
        if (again) {
            again = false;
            void syncOffline();
        }
    }
};

export const setPlaylistOffline = async (playlistId: string, serverId: string, on: boolean) => {
    if (on) {
        usePhoneStore.setState((s) => ({
            offlinePlaylists: { ...s.offlinePlaylists, [playlistId]: serverId },
        }));
        void syncOffline();
        return;
    }
    const rest = { ...usePhoneStore.getState().offlinePlaylists };
    delete rest[playlistId];
    usePhoneStore.setState({ offlinePlaylists: rest });
    await dropReason(playlistId);
};

export const setAlbumOffline = async (albumId: string, serverId: string, on: boolean) => {
    if (on) {
        usePhoneStore.setState((s) => ({
            offlineAlbums: { ...s.offlineAlbums, [albumId]: serverId },
        }));
        void syncOffline();
        return;
    }
    const rest = { ...usePhoneStore.getState().offlineAlbums };
    delete rest[albumId];
    usePhoneStore.setState({ offlineAlbums: rest });
    await dropReason(ALBUM + albumId);
};

export const setSongOffline = async (song: Song, on: boolean) => {
    if (on) {
        usePhoneStore.setState((s) => ({
            offlineSongs: { ...s.offlineSongs, [song.id]: { serverId: song._serverId, song } },
        }));
        void syncOffline();
        return;
    }
    const rest = { ...usePhoneStore.getState().offlineSongs };
    delete rest[song.id];
    usePhoneStore.setState({ offlineSongs: rest });
    await dropReason(SONG, song.id);
};

export const setFavoritesOffline = async (on: boolean) => {
    usePhoneStore.getState().set({ offlineFavorites: on });
    if (on) void syncOffline();
    else await dropReason(FAV);
};

// why a saved song is there, for people: "Saved on its own", "In Favourites"...
export const offlineReasons = (tags: string[]) => ({
    album: tags.some((t) => t.startsWith(ALBUM)),
    favorite: tags.includes(FAV),
    playlist: tags.some((t) => t !== SONG && t !== FAV && !t.startsWith(ALBUM)),
    song: tags.includes(SONG),
});

// favourites changed (a heart was tapped): when favourites download by themselves, catch up in a moment
let favTimer = 0;
export const favoritesChanged = () => {
    if (!usePhoneStore.getState().settings.offlineFavorites) return;
    window.clearTimeout(favTimer);
    favTimer = window.setTimeout(() => void syncOffline(), 4000);
};

export const clearOffline = async () => {
    if (!inBrowserStore()) await sourMedia('clearOffline').catch(() => undefined);
    else {
        for (const link of webUrls.values()) URL.revokeObjectURL(link);
        webUrls.clear();
        savedCopies.clear();
        lookedUp.clear();
        if ('caches' in window) await caches.delete(CACHE);
    }
    usePhoneStore.setState({
        offline: {},
        offlineAlbums: {},
        offlinePlaylists: {},
        offlineSongs: {},
    });
    usePhoneStore.getState().set({ offlineFavorites: false });
};
