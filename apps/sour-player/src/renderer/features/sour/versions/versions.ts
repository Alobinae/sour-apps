import { create } from 'zustand';

import { useHermesVideoStore } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { isPodcast } from '/@/renderer/features/sour/podcasts/podcast-id';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { songKeysFor } from '/@/renderer/features/sour/versions/version-keys';
import { useAuthStore } from '/@/renderer/store/auth.store';
import {
    type QueueSong,
    type ServerListItemWithCredential,
    ServerType,
    type Song,
} from '/@/shared/types/domain-types';

// Sour Player 0.15, with Hermes Music 3.16: versions of a song (a Kasane Teto cover, a sped-up edit...) live under
// the song on Hermes Music, so search and the library only show the song itself. Starting the song asks which
// version to play; everywhere else (albums, playlists, shuffle, Auto DJ) it's the version you've played most, or
// the original until you've played another. Hermes measures where each version sits against the original, so
// versions that line up switch mid-song in step (see version-deck.tsx).

export const ORIGINAL = 'original';

// (0.15.1) a version I hearted (song: the music server's song id, to play it from the favourites)
export interface HeartedVersion {
    at: number;
    id: string;
    song: null | string;
}

// (0.17, Hermes Music 3.18) what kind of version it is. Hermes works it out from the version's name and the title it
// came with ("Instrumental", "off vocal", "Live at...", "Kasane Teto ver."); admins and whoever asked for it can
// change it. null: nothing in particular. Older Hermes Music sends no kind at all (undefined).
export type VersionKind = 'acoustic' | 'cover' | 'instrumental' | 'live' | 'other' | 'remix';
export const VERSION_KINDS: VersionKind[] = [
    'instrumental',
    'live',
    'acoustic',
    'remix',
    'cover',
    'other',
];
export const KIND_NAMES: Record<VersionKind, string> = {
    acoustic: 'Acoustic',
    cover: 'Cover',
    instrumental: 'Instrumental',
    live: 'Live',
    other: 'Something else',
    remix: 'Remix',
};

export interface SongVersion {
    at?: string;
    by: null | string;
    gain: number;
    id: string;
    kind?: null | VersionKind;
    label: string;
    // plays in step with the original (the same arrangement and tempo)
    lineUp: boolean;
    link: null | string;
    moved: boolean;
    // seconds to add to a moment in the original to get the same moment in this version
    offset: number;
    profile: null | string;
    requested: boolean;
    seconds: number;
    timing: string;
    video: null | {
        channel: string;
        // where this version's audio starts in its video
        offset: number;
        timing: string;
        title: string;
        videoId: string;
    };
}

export interface VersionedSong {
    artist: string;
    key: string;
    keys: string[];
    title: string;
    versions: SongVersion[];
}

interface VersionsState {
    // (0.17) versions I asked for (so I can rename or remove them on any computer I sign in on)
    asked: string[];
    // when the list last changed (hooks re-read on it)
    at: number;
    byKey: Record<string, VersionedSong>;
    // (0.15.1) my hearted versions: song key -> versions, oldest first
    favs: Record<string, HeartedVersion[]>;
    // my plays: song key -> version id ("original" too) -> plays
    mine: Record<string, Record<string, number>>;
    // (0.17) where the list came from: "hermes:<Hermes Music address>" or "nd:<music server id>" (the Sour Versions
    // plugin in Navidrome). A saved list only counts for the place it came from
    source: string;
    // the Hermes Music the versions play from (their audio is always there)
    url: string;
}

const CACHE = 'sour-versions';
const index = (songs: VersionedSong[]) => {
    const out: Record<string, VersionedSong> = {};
    for (const s of songs) for (const k of s.keys?.length ? s.keys : [s.key]) out[k] = s;
    return out;
};
// the last list, so the first song after starting the app already plays the right version
const readCache = (): VersionsState => {
    try {
        const raw = JSON.parse(localStorage.getItem(CACHE) || 'null');
        if (raw && Array.isArray(raw.songs))
            return {
                asked: Array.isArray(raw.asked) ? raw.asked : [],
                at: 1,
                byKey: index(raw.songs),
                favs: raw.favs || {},
                mine: raw.mine || {},
                // (lists saved by 0.16 came from Hermes Music)
                source: raw.source || (raw.url ? `hermes:${raw.url}` : ''),
                url: raw.url || '',
            };
    } catch {
        // nothing saved
    }
    return { asked: [], at: 0, byKey: {}, favs: {}, mine: {}, source: '', url: '' };
};

export const useVersions = create<VersionsState>(() => readCache());

const hermes = () => useHermesVideoStore.getState().url;
const me = () => useSourStore.getState().me;

const save = () => {
    const { asked, byKey, favs, mine, source, url } = useVersions.getState();
    const songs = [...new Set(Object.values(byKey))];
    try {
        localStorage.setItem(CACHE, JSON.stringify({ asked, favs, mine, songs, source, url }));
    } catch {
        // not kept then
    }
};

// ---- (0.17) where versions live ----
// Hermes Music keeps the list of versions and everyone's plays and hearts (by Navidrome account from Hermes
// Music 3.18). One day a Navidrome plugin, "Sour Versions", may keep the list, plays and hearts instead
// (docs/versions-plugin.md); the audio, requests and putting a song under another always stay on Hermes Music.
// Everything goes through a VersionsBackend, so only this file knows which one answers. The plugin is only used
// when Navidrome answers its ping.

export interface VersionsBackend {
    favorite: (key: string, version: string, on: boolean, songId?: string) => Promise<unknown>;
    fileUrl: (id: string) => string;
    // "hermes:<address>" or "nd:<music server id>"
    id: string;
    link: (
        song: Song,
        under: { artist: string; file?: string; title: string },
        label?: string,
    ) => Promise<{ id: string; label: string; under: { artist: string; title: string } }>;
    list: () => Promise<null | VersionsList>;
    // the version's "Hermes Music is too old" (or "the plugin is too old") message
    oldMessage: (what: string) => string;
    played: (key: string, version: string) => Promise<unknown>;
    remove: (id: string) => Promise<unknown>;
    rename: (id: string, label: string, kind?: null | VersionKind) => Promise<SongVersion>;
    request: (song: Song, query: string, label?: string, by?: string) => Promise<unknown>;
    unlink: (id: string) => Promise<unknown>;
    video: (id: string, link: string) => Promise<unknown>;
}

interface VersionsList {
    asked: string[];
    favs: Record<string, HeartedVersion[]>;
    // whether it keeps hearts (Hermes Music 3.16.1 and newer)
    hearts: boolean;
    mine: Record<string, Record<string, number>>;
    songs: VersionedSong[];
}

// (0.17) the Hermes Music version that knows kinds and Navidrome logins for versions
export const NEXT_HERMES = '3.18';
const UPDATE_HERMES = 'in Umbrel: App Store → Hermes Music → Update';

// The Navidrome login the app already uses ("u=..&t=..&s=.."), for Hermes Music and the plugin to know who's asking.
// Not for Jellyfin (its token isn't a Subsonic login, and Hermes Music can't check it).
export const loginOf = (server?: null | ServerListItemWithCredential) => {
    const credential = server?.credential || '';
    if (!server || server.type === ServerType.JELLYFIN || !/(^|&)u=/.test(credential)) return '';
    try {
        return new URLSearchParams(credential).toString();
    } catch {
        return '';
    }
};
const currentServer = () => useAuthStore.getState().currentServer;

const answer = async <T>(res: Response, who: string): Promise<T> => {
    const json = await res.json().catch(() => ({}));
    // (Hermes Music 3.16.2 and newer mark a request it doesn't know yet: update it)
    if (!res.ok)
        throw Object.assign(new Error(json.error || `${who} returned ${res.status}`), {
            oldHermes: !!json.update,
            status: res.status,
        });
    return json as T;
};

// ---- Hermes Music ----
const fileAt = (url: string, id: string) => `${url}/api/versions/file?id=${encodeURIComponent(id)}`;
const hermesBackend = (url: string): VersionsBackend => {
    const login = () => loginOf(currentServer());
    // (0.17) the Navidrome login beside the profile and its key: Hermes Music 3.18 keeps plays and hearts by account
    const auth = () => {
        const who = me();
        const credential = login();
        return {
            ...(who ? { key: who.key, profile: who.id } : {}),
            ...(credential ? { credential } : {}),
        };
    };
    const post = async <T = any>(path: string, body: Record<string, unknown>): Promise<T> =>
        answer<T>(
            await fetch(`${url}${path}`, {
                body: JSON.stringify(body),
                headers: { 'content-type': 'application/json' },
                method: 'POST',
            }),
            'Hermes Music',
        );
    const songArtist = (song: Song) => song.artistName || song.albumArtistName || '';
    return {
        favorite: (key, version, on, songId) =>
            post('/api/versions/favorite', { ...auth(), on, song: key, songId, version }),
        fileUrl: (id) => fileAt(url, id),
        id: `hermes:${url}`,
        link: (song, under, label) =>
            post('/api/versions/link', {
                ...auth(),
                album: song.album,
                artist: songArtist(song),
                file: song.path,
                label,
                title: song.name,
                under,
            }),
        list: async () => {
            const who = me();
            const q = new URLSearchParams(login());
            if (who) q.set('profile', who.id);
            const query = q.toString();
            const res = await fetch(`${url}/api/versions${query ? `?${query}` : ''}`);
            if (!res.ok) return null; // an older Hermes Music: no versions
            const json = await res.json().catch(() => null);
            if (!json || !Array.isArray(json.songs)) return null;
            return {
                asked: Array.isArray(json.asked) ? json.asked : [],
                favs: json.favs || {},
                hearts: 'favs' in json,
                mine: json.mine || {},
                songs: json.songs,
            };
        },
        oldMessage: (what) =>
            `Update Hermes Music to ${what}: it needs ${NEXT_HERMES} or newer (${UPDATE_HERMES})`,
        played: (key, version) => post('/api/versions/played', { ...auth(), song: key, version }),
        remove: (id) => post('/api/versions/remove', { ...auth(), id }),
        rename: (id, label, kind) =>
            post('/api/versions/rename', {
                ...auth(),
                id,
                label,
                ...(kind !== undefined ? { kind } : {}),
            }),
        // "Request a version": a link, or a few words to look for
        request: (song, query, label, by) =>
            post('/api/requests', {
                by,
                label,
                of: { artist: songArtist(song), file: song.path, title: song.name },
                profile: me()?.id,
                query,
                type: 'version',
            }),
        unlink: (id) => post('/api/versions/unlink', { ...auth(), id }),
        video: (id, link) => post('/api/versions/video', { ...auth(), id, link }),
    };
};

// ---- the Sour Versions plugin in Navidrome (not out yet: Navidrome can't answer apps from a plugin so far) ----
// It answers at <music server>/rest/ext/sour-versions/<what>, with the Subsonic login like any Navidrome call,
// in Hermes Music's own shapes. The audio, requests and "put it under another song" stay with Hermes Music.
const PLUGIN = 'sour-versions';
const pluginBackend = (
    server: ServerListItemWithCredential,
    files: VersionsBackend,
): VersionsBackend => {
    const base = server.url.replace(/\/+$/, '');
    const at = (what: string) =>
        `${base}/rest/ext/${PLUGIN}/${what}?${loginOf(server)}&v=1.16.1&c=sour&f=json`;
    const oldMessage = (what: string) =>
        `Update the Sour Versions plugin in Navidrome to ${what} (an admin updates it in Navidrome's Plugins page)`;
    const unwrap = (json: any) => json?.['subsonic-response']?.sourVersions ?? json;
    const post = async <T = any>(what: string, body: Record<string, unknown>): Promise<T> => {
        const res = await fetch(at(what), {
            body: JSON.stringify(body),
            headers: { 'content-type': 'application/json' },
            method: 'POST',
        });
        // a plugin from before this request: it doesn't know the address
        if (res.status === 404)
            throw Object.assign(new Error(oldMessage('do that')), { oldHermes: true, status: 404 });
        return unwrap(await answer<T>(res, 'Navidrome'));
    };
    return {
        favorite: (key, version, on, songId) =>
            post('favorite', { on, song: key, songId, version }),
        fileUrl: files.fileUrl,
        id: `nd:${server.id}`,
        link: files.link,
        list: async () => {
            const res = await fetch(at('list'));
            if (!res.ok) return null;
            const json = unwrap(await res.json().catch(() => null));
            if (!json || !Array.isArray(json.songs)) return null;
            return {
                asked: Array.isArray(json.asked) ? json.asked : [],
                favs: json.favs || {},
                hearts: true,
                mine: json.mine || {},
                songs: json.songs,
            };
        },
        oldMessage,
        played: (key, version) => post('played', { song: key, version }),
        remove: (id) => post('remove', { id }),
        rename: (id, label, kind) =>
            post('rename', { id, label, ...(kind !== undefined ? { kind } : {}) }),
        request: files.request,
        unlink: (id) => post('unlink', { id }),
        video: (id, link) => post('video', { id, link }),
    };
};

// Which music servers have the plugin (server id -> yes / no). Asked once per session (a ping); until it answers, the
// last list's source says.
const placeFromCache = () => {
    const { source } = useVersions.getState();
    return source.startsWith('nd:') ? { [source.slice(3)]: true } : {};
};
const usePlace = create<{ plugin: Record<string, boolean> }>(() => ({ plugin: placeFromCache() }));
const pinged = new Map<string, Promise<boolean>>();
const pingPlugin = (server: null | ServerListItemWithCredential) => {
    if (!server || server.type !== ServerType.NAVIDROME || !loginOf(server))
        return Promise.resolve(false);
    let p = pinged.get(server.id);
    if (!p) {
        const stop = new AbortController();
        const timer = window.setTimeout(() => stop.abort(), 5000);
        const base = server.url.replace(/\/+$/, '');
        p = fetch(`${base}/rest/ext/${PLUGIN}/ping?${loginOf(server)}&v=1.16.1&c=sour&f=json`, {
            signal: stop.signal,
        })
            .then(async (res) => {
                if (!res.ok) return false; // 404: no plugin (or a Navidrome that can't have one)
                const json = await res.json().catch(() => null);
                // only our plugin says this (any other answer is Navidrome's own "not found")
                return !!(json?.sourVersions || json?.['subsonic-response']?.sourVersions);
            })
            .catch(() => false)
            .finally(() => window.clearTimeout(timer));
        pinged.set(server.id, p);
        void p.then((on) =>
            usePlace.setState((s) => ({ plugin: { ...s.plugin, [server.id]: on } })),
        );
    }
    return p;
};

// where versions are for this music server and Hermes Music ('' while there's no Hermes Music: versions play from it)
const sourceFor = (hermesUrl: string, serverId: string, plugin: Record<string, boolean>) =>
    !hermesUrl ? '' : serverId && plugin[serverId] ? `nd:${serverId}` : `hermes:${hermesUrl}`;
export const versionsSource = () =>
    sourceFor(hermes(), currentServer()?.id || '', usePlace.getState().plugin);
// the same in components
export const useVersionsSource = () => {
    const hermesUrl = useHermesVideoStore((s) => s.url);
    const serverId = useAuthStore((s) => s.currentServer?.id) || '';
    const plugin = usePlace((s) => s.plugin);
    return sourceFor(hermesUrl, serverId, plugin);
};

// the backend that answers now
export const versionsBackend = (): VersionsBackend => {
    const files = hermesBackend(hermes());
    const server = currentServer();
    return server && usePlace.getState().plugin[server.id] ? pluginBackend(server, files) : files;
};

// the last list loaded, and the state it made
let lastLoad: { raw: string; state: null | VersionsState } = { raw: '', state: null };

// (0.15.2) answers whether the place versions live keeps hearts (Hermes Music 3.16.1 and newer send them with
// the list), null when it couldn't tell
export const loadVersions = async (): Promise<boolean | null> => {
    const url = hermes();
    if (!url) return null;
    const server = currentServer();
    await pingPlugin(server);
    let backend = versionsBackend();
    let got = await backend.list().catch(() => null);
    // the plugin stopped answering (taken out, or turned off): Hermes Music still knows
    if (!got && backend.id.startsWith('nd:') && server) {
        usePlace.setState((s) => ({ plugin: { ...s.plugin, [server.id]: false } }));
        backend = versionsBackend();
        got = await backend.list().catch(() => null);
    }
    if (!got) return null;
    // the same list as last time and nothing changed here since: no new state and no rewrite of the cache
    const raw = JSON.stringify([got.asked, got.favs, got.mine, got.songs, backend.id, url]);
    if (raw === lastLoad.raw && useVersions.getState() === lastLoad.state) return got.hearts;
    useVersions.setState({
        asked: got.asked,
        at: Date.now(),
        byKey: index(got.songs),
        favs: got.favs,
        mine: got.mine,
        source: backend.id,
        url,
    });
    save();
    lastLoad = { raw, state: useVersions.getState() };
    return got.hearts;
};

type SongLike = Partial<Pick<Song, 'id'>> &
    Pick<Song, 'albumArtistName' | 'albumArtists' | 'artistName' | 'artists' | 'name'>;

// the song's versions in a list (null when it has none)
const entryIn = (
    byKey: Record<string, VersionedSong>,
    listSource: string,
    source: string,
    song?: null | SongLike,
): null | VersionedSong => {
    if (!song?.name || isPodcast(song as QueueSong)) return null;
    if (!listSource || listSource !== source) return null;
    for (const k of songKeysFor(song)) if (byKey[k]?.versions?.length) return byKey[k];
    return null;
};

// the song's versions (null when it has none)
export const versionsOf = (song?: null | SongLike): null | VersionedSong => {
    const { byKey, source } = useVersions.getState();
    return entryIn(byKey, source, versionsSource(), song);
};

// The same in components, re-read when the list changes. (The React Compiler keeps what a component works out
// for as long as its inputs stay the same, so everything here comes from the stores' hooks, not getState.)
export const useSongVersions = (song?: null | SongLike) => {
    const byKey = useVersions((s) => s.byKey);
    const listSource = useVersions((s) => s.source);
    const source = useVersionsSource();
    return entryIn(byKey, listSource, source, song);
};
// (0.17) whether the saved list belongs to this music server and Hermes Music (for pages that read the list
// themselves)
export const useVersionsReady = () => {
    const listSource = useVersions((s) => s.source);
    const source = useVersionsSource();
    return !!listSource && listSource === source;
};
// (0.17) a version I asked for (I can rename or remove it): by my profile, or by my Navidrome account
export const useAskedByMe = (v: SongVersion) => {
    const meId = useSourStore((s) => s.me?.id);
    const asked = useVersions((s) => s.asked);
    return (!!meId && v.profile === meId) || asked.includes(v.id);
};
// my plays of each version, and the versions I hearted (in components)
export const useMyPlays = (entry: null | VersionedSong) => {
    const mine = useVersions((s) => s.mine);
    return (entry && mine[entry.key]) || {};
};
export const useHeartedIds = (entry: null | VersionedSong) => {
    const favs = useVersions((s) => s.favs);
    return entry
        ? (favs[entry.key] || [])
              .map((f) => f.id)
              .filter((id) => entry.versions.some((v) => v.id === id))
        : [];
};

export const findVersion = (entry: null | VersionedSong, id: string) =>
    id === ORIGINAL ? null : (entry?.versions.find((v) => v.id === id) ?? null);
export const versionLabel = (entry: null | VersionedSong, id: string) =>
    id === ORIGINAL ? 'Original' : (findVersion(entry, id)?.label ?? 'Another version');
// seconds from the original's timeline to this version's
export const versionOffset = (entry: null | VersionedSong, id: string) =>
    findVersion(entry, id)?.offset ?? 0;
// plays in step with the original (so it can switch mid-song, and share the ears)
export const inStep = (entry: null | VersionedSong, id: string) =>
    id === ORIGINAL || !!findVersion(entry, id)?.lineUp;
// how much louder or quieter it has to play to match the original
export const versionGain = (entry: null | VersionedSong, id: string) => {
    const g = findVersion(entry, id)?.gain ?? 1;
    return g > 0 ? g : 1;
};

export const myPlays = (entry: VersionedSong) => useVersions.getState().mine[entry.key] || {};

// (0.15.1) the versions of the song I hearted (oldest first)
export const heartedVersions = (entry: null | VersionedSong) =>
    entry
        ? (useVersions.getState().favs[entry.key] || [])
              .map((f) => f.id)
              .filter((id) => !!findVersion(entry, id))
        : [];
export const isHearted = (entry: null | VersionedSong, id: string) =>
    heartedVersions(entry).includes(id);

// the version that plays when the song comes up (albums, playlists, shuffle, Auto DJ): a version you hearted
// (with the original too if the song itself is a favourite), the one you play most when there are several;
// without hearts, the version you've played most (the original until you've played another). Ties stay with
// the first in line (your oldest heart, or the original)
export const favouriteVersion = (entry: VersionedSong, songFavorite = false) => {
    const plays = myPlays(entry);
    const hearted = heartedVersions(entry);
    const pool = hearted.length
        ? [...hearted, ...(songFavorite ? [ORIGINAL] : [])]
        : [ORIGINAL, ...entry.versions.map((v) => v.id)];
    let best = pool[0];
    let most = plays[best] || 0;
    for (const id of pool.slice(1)) {
        const n = plays[id] || 0;
        if (n > most) {
            best = id;
            most = n;
        }
    }
    return best;
};

// (0.15.2) a Hermes Music (or, 0.17, a Sour Versions plugin) too old for something: say so, instead of the error
// it gives
const OLD_HERMES_HEARTS = `Update Hermes Music to heart versions: it needs 3.16.1 or newer (${UPDATE_HERMES})`;
const oldHermes = (message: string) => Object.assign(new Error(message), { oldHermes: true });
export const isOldHermes = (e: unknown) => !!(e as null | { oldHermes?: boolean })?.oldHermes;

// heart a version (or not): kept on Hermes Music for me; songId lets the favourites play it
export const heartVersion = async (
    entry: VersionedSong,
    id: string,
    on: boolean,
    songId?: string,
) => {
    const before = useVersions.getState().favs;
    const row = (before[entry.key] || []).filter((f) => f.id !== id);
    const next = on ? [...row, { at: Date.now(), id, song: songId ?? null }] : row;
    useVersions.setState({ at: Date.now(), favs: { ...before, [entry.key]: next } });
    save();
    const backend = versionsBackend();
    try {
        await backend.favorite(entry.key, id, on, songId);
    } catch (e) {
        useVersions.setState({ at: Date.now(), favs: before });
        save();
        // (0.15.2) Hermes Music before 3.16.1 doesn't know hearts (3.16.0 answers "no such version"): its list
        // comes without them. Asked again each time, so it works as soon as Hermes Music is updated
        if ((e as { status?: number }).status === 404 && backend.id.startsWith('hermes:')) {
            const hearts = await loadVersions().catch(() => null);
            if (hearts === false) throw oldHermes(OLD_HERMES_HEARTS);
        }
        throw e;
    }
};

// ---- which version each song in the queue plays ----
// queue item (_uniqueId) -> version: decided when it's first loaded, so it never changes under the player
const picks = new Map<string, string>();
// "Which version?": the version picked for the song that's about to start
let pending: null | { at: number; songId: string; version: string } = null;

export const startWithVersion = (songId: string, version: string) => {
    pending = { at: Date.now(), songId, version };
};
export const setPick = (uniqueId: string, version: string) => picks.set(uniqueId, version);
// a list whose songs say their own version (Library rows) is about to start: a pick still waiting from
// somewhere else (a "replace the queue?" answered with no) must not be applied to it
export const dropWaitingPick = () => {
    pending = null;
};

// (0.17) A row of Library > Instrumentals / Versions plays its song in one version. That version rides on the
// song itself, under this name, so it is already there when the queue hands the item to the player: a speaker
// (DLNA) and mpv ask for the song's address the moment it is added, before anything could be told about the
// new queue item. It stays on the queue item on purpose (the saved queue keeps it too), so the queue comes
// back in the same version after a restart.
export const ROW_VERSION = '_libraryVersion';
const rowVersion = (song: QueueSong) => {
    const version = (song as { [ROW_VERSION]?: unknown })[ROW_VERSION];
    return typeof version === 'string' && version ? version : null;
};

// (0.16.2) versions this device gave up on for a queue item (a file it can't read): Group Play and listening
// along don't put them back - the phone would reload into the same failure for the rest of the song
const gaveUp = new Set<string>();
export const markUnplayable = (uniqueId: string, version: string) => {
    if (gaveUp.size > 500) gaveUp.clear();
    gaveUp.add(`${uniqueId}|${version}`);
};
export const isUnplayable = (uniqueId: string | undefined, version: string) =>
    gaveUp.has(`${uniqueId}|${version}`);

export const pickFor = (song: QueueSong): string => {
    const entry = versionsOf(song);
    const uid = song._uniqueId;
    const had = uid ? picks.get(uid) : undefined;
    if (had && (had === ORIGINAL || findVersion(entry, had))) return had;
    // a version picked by hand a moment ago comes first: the queue's own menu starts a queue item again in
    // another version, and that item still carries its Library row's mark
    if (pending && pending.songId === song.id && Date.now() - pending.at < 20000) {
        const version =
            pending.version === ORIGINAL || findVersion(entry, pending.version)
                ? pending.version
                : ORIGINAL;
        pending = null;
        if (uid) picks.set(uid, version);
        return version;
    }
    // the version its Library row asked for (a version that has been removed since: decided like any song)
    const row = rowVersion(song);
    if (row && (row === ORIGINAL || findVersion(entry, row))) {
        if (uid) picks.set(uid, row);
        return row;
    }
    // not decided while the list isn't here yet (it may still come before the song starts)
    if (!entry) return ORIGINAL;
    const version = favouriteVersion(entry, !!song.userFavorite);
    if (uid) picks.set(uid, version);
    return version;
};

// (the audio is always on Hermes Music, wherever the list lives)
export const versionFileUrl = (id: string) => fileAt(hermes(), id);

// what the player plays for a queue item: a version's address, or nothing (the music server's own)
export const versionStream = (song?: QueueSong) => {
    if (!song || isPodcast(song)) return { url: undefined, version: ORIGINAL };
    const version = pickFor(song);
    return { url: version === ORIGINAL ? undefined : versionFileUrl(version), version };
};

// which version each queue item's player actually loaded (the song that's playing keeps its address)
export const useLoaded = create<{ v: Record<string, string> }>(() => ({ v: {} }));
export const noteLoaded = (uniqueId: string, version: string) => {
    const { v } = useLoaded.getState();
    if (v[uniqueId] === version) return;
    const keys = Object.keys(v);
    const kept = keys.length > 300 ? Object.fromEntries(keys.slice(-200).map((k) => [k, v[k]])) : v;
    useLoaded.setState({ v: { ...kept, [uniqueId]: version } });
};
export const loadedVersion = (uniqueId?: string) =>
    (uniqueId && useLoaded.getState().v[uniqueId]) || ORIGINAL;

// Lyrics, karaoke and music videos are timed to the original: when the player plays a version, take this many
// seconds off its position (inStep false: the version doesn't line up, so they can't follow it)
export const useOriginalShift = (song?: null | QueueSong) => {
    const entry = useSongVersions(song);
    const main = useLoaded((s) => (song?._uniqueId ? s.v[song._uniqueId] : undefined)) ?? ORIGINAL;
    return { entry, inStep: inStep(entry, main), shift: versionOffset(entry, main), version: main };
};

// the iPhone player stays silent while split ears play both versions through their own sound (see the deck)
export const useMainMute = create<{ on: boolean }>(() => ({ on: false }));

// switching by reloading the player (iPhones, and versions that don't line up): the song's address changes
// once more, and where to carry on from
export const useVersionReloads = create<{ n: Record<string, number> }>(() => ({ n: {} }));
let reloadSeek: null | { at: number; seconds: number; uid: string } = null;
// (0.16.2) where the song was, on the original's clock, when the reload was asked for - kept until the new
// address can play. A version that never loads (a file this phone can't read) or a second switch before the
// first has loaded goes back there; without it both started the song from the top
let origin: null | { seconds: number; uid: string } = null;
export const reloadWith = (
    uniqueId: string,
    version: string,
    seconds: number,
    back: null | number = null,
) => {
    picks.set(uniqueId, version);
    reloadSeek = { at: Date.now(), seconds, uid: uniqueId };
    origin = back !== null && back > 0.5 ? { seconds: back, uid: uniqueId } : null;
    useVersionReloads.setState((s) => ({ n: { ...s.n, [uniqueId]: (s.n[uniqueId] || 0) + 1 } }));
};
// the player asks where to start once the new address has loaded
export const takeReloadSeek = (uniqueId?: string) => {
    if (!reloadSeek || reloadSeek.uid !== uniqueId || Date.now() - reloadSeek.at > 20000)
        return null;
    const { seconds } = reloadSeek;
    reloadSeek = null;
    return seconds;
};
export const reloadOrigin = (uniqueId?: string) =>
    origin && origin.uid === uniqueId ? origin.seconds : null;
// the new address can play (or the listener moved the song themselves): the way back is no longer needed
export const reloadArrived = () => {
    origin = null;
};
// (0.16.2) the moment a reloading player is heading for (on the new version's clock), until it gets there. Its
// own clock reads 0:00 while the new address loads
let heading: null | { seconds: number; uid: string } = null;
export const setReloadHeading = (uniqueId: string | undefined, seconds: null | number) => {
    heading = uniqueId && seconds !== null && seconds > 0.5 ? { seconds, uid: uniqueId } : null;
};
export const reloadHeading = (uniqueId?: string) =>
    heading && heading.uid === uniqueId ? heading.seconds : null;

// ---- what the app asks (through whichever backend answers now) ----
export const versionsApi = {
    // (0.17) what kind of version it is (null: nothing in particular). A Hermes Music from before kinds answers
    // the rename without one: say to update it
    kind: async (v: SongVersion, kind: null | VersionKind) => {
        const backend = versionsBackend();
        const out = await backend.rename(v.id, v.label, kind);
        if (!out || !('kind' in out))
            throw oldHermes(backend.oldMessage('say what kind of version it is'));
        return out;
    },
    // admins: a song in the library becomes a version of another
    link: (song: Song, under: { artist: string; file?: string; title: string }, label?: string) =>
        versionsBackend().link(song, under, label),
    played: (key: string, version: string) => versionsBackend().played(key, version),
    remove: (id: string) => versionsBackend().remove(id),
    rename: (id: string, label: string) => versionsBackend().rename(id, label),
    // "Request a version": a link, or a few words to look for
    request: (song: Song, query: string, label?: string, by?: string) =>
        versionsBackend().request(song, query, label, by),
    unlink: (id: string) => versionsBackend().unlink(id),
    video: (id: string, link: string) => versionsBackend().video(id, link),
};

// a play counts right away here too, so the next start already knows your favourite
export const countPlay = (entry: VersionedSong, version: string) => {
    useVersions.setState((s) => {
        const row = { ...(s.mine[entry.key] || {}) };
        row[version] = (row[version] || 0) + 1;
        return { at: Date.now(), mine: { ...s.mine, [entry.key]: row } };
    });
    save();
    versionsApi.played(entry.key, version).catch(() => undefined);
};
