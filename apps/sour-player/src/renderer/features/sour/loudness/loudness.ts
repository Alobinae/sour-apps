import { create } from 'zustand';

import { hermesBase } from '/@/renderer/features/sour/podcasts/podcast-id';
import { loginOf } from '/@/renderer/features/sour/versions/versions';
import { getServerById } from '/@/renderer/store/auth.store';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { QueueSong, ServerType } from '/@/shared/types/domain-types';

// Sour Player 0.17: Even out quiet songs, and Boost. Hermes Music measures how loud each song of the library is
// (GET /api/loudness?ids=a,b,c with the Navidrome login of the songs' server). A quiet song is played louder by
// the difference to the usual level, plus the boost picked in the settings. Computers and Android do it in the
// player (a gain, then a limiter, see level.ts); iPhones can't change the sound in the app, so they play a louder
// copy Hermes Music makes (see loud-copy.ts).

// the usual level of today's music (integrated loudness, LUFS): quieter songs are brought up to it
export const TARGET_LUFS = -14;
// a song is never raised by more than this (a very quiet recording would turn into noise)
export const MAX_EVEN_DB = 9;
// and the whole raise (even out and boost) stays below this
export const MAX_TOTAL_DB = 12;
// the Hermes Music that measures songs and makes louder copies
export const LOUD_HERMES = '3.19.0';
// a song Hermes hadn't measured yet (or a lookup that failed) is asked about again after this long, no sooner
const ASK_AGAIN_MS = 2 * 60 * 1000;
// how many songs one lookup asks about
const BATCH = 40;
// the only song ids Hermes Music is asked about
const GOOD_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const BOOSTS = [0, 3, 6, 9] as const;
export type BoostDb = (typeof BOOSTS)[number];

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const half = (db: number) => Math.round(db * 2) / 2;

// How much louder a song is played to even it out, from what Hermes Music answered for it: its own figure
// (gainDb) when it gives one, else worked out from the song's loudness. Only ever louder: a loud song is left
// as it is. Undefined when there is nothing to go on (not measured yet).
export const evenOutDb = (entry: unknown): number | undefined => {
    if (entry === null || entry === undefined) return undefined;
    const e = (typeof entry === 'number' ? { lufs: entry } : entry) as {
        gainDb?: unknown;
        integrated?: unknown;
        lufs?: unknown;
    };
    if (typeof e.gainDb === 'number' && Number.isFinite(e.gainDb)) {
        return half(clamp(e.gainDb, 0, MAX_EVEN_DB));
    }
    const lufs = typeof e.lufs === 'number' ? e.lufs : e.integrated;
    if (typeof lufs !== 'number' || !Number.isFinite(lufs)) return undefined;
    return half(clamp(TARGET_LUFS - lufs, 0, MAX_EVEN_DB));
};

// the whole raise for a song: even out (when on and known) plus the boost, to half a dB
export const totalDb = (even: number | undefined, evenOut: boolean, boost: number) =>
    half(clamp((evenOut ? (even ?? 0) : 0) + (boost || 0), 0, MAX_TOTAL_DB));

export const levelSettings = () => {
    const { boostDb, evenOut } = useSettingsStore.getState().playback;
    return { boost: (boostDb ?? 0) as number, evenOut: evenOut ?? true };
};

// a song of the main library (Navidrome / OpenSubsonic): podcasts, radio, files on this device and Hermes-only
// items have ids of their own (with a "kind:" in front) and aren't measured
export const isLibrarySong = (song?: null | QueueSong): song is QueueSong =>
    !!song?.id &&
    !!song._serverId &&
    GOOD_ID.test(song.id) &&
    (song._serverType === ServerType.NAVIDROME || song._serverType === ServerType.SUBSONIC);

// the Navidrome login of the song's own server ("u=..&t=..&s=.."), as its stream carries it; '' when there's none
export const songLogin = (song: QueueSong) => loginOf(getServerById(song._serverId));

// why the choices can't work here: an older Hermes Music, or one that can't see its music folder
export type LoudOff = 'music' | 'old';

interface LoudnessState {
    // bumped whenever an answer arrives (what reads gainFor redraws)
    n: number;
    // this Hermes Music measures songs (3.19+, and it sees its music folder): null until known
    supported: boolean | null;
    why: LoudOff | null;
}
export const useLoudness = create<LoudnessState>(() => ({ n: 0, supported: null, why: null }));

// even-out dB per server and song; null: asked, nothing yet (asked again after ASK_AGAIN_MS)
const known = new Map<string, { at: number; db: null | number }>();
// waiting to be asked about: key -> the song's server and id
const pending = new Map<string, { id: string; server: string }>();
const asking = new Set<string>();
let timer = 0;
// the Hermes address the answers are from (another address starts over)
let from = '';
// when Hermes Music couldn't be reached: nothing waits for it for a minute (see loud-copy)
let downAt = 0;

const keyOf = (song: QueueSong) => `${song._serverId}/${song.id}`;

export const hermesDown = () => Date.now() - downAt < 60 * 1000;
export const noteHermesDown = () => {
    downAt = Date.now();
};

// (a Hermes that couldn't see its music folder is asked again after a while: the folder may come back)
let musicAt = 0;
const MUSIC_AGAIN_MS = 5 * 60 * 1000;
const sameHermes = (base: string) => {
    const { supported, why } = useLoudness.getState();
    if (supported === false && why === 'music' && Date.now() - musicAt > MUSIC_AGAIN_MS) {
        useLoudness.setState({ supported: null, why: null });
    }
    if (base === from) return;
    from = base;
    known.clear();
    useLoudness.setState({ supported: null, why: null });
};

const answered = () => useLoudness.setState((s) => ({ n: s.n + 1 }));

// the even-out dB for a song (undefined: not known)
export const gainFor = (song: QueueSong): number | undefined =>
    known.get(keyOf(song))?.db ?? undefined;

// can a song's loudness still come (Hermes with the lookup, reachable, not asked in vain just now)?
export const mayLearn = (song?: null | QueueSong) => {
    const base = hermesBase();
    if (!base || useLoudness.getState().supported === false || hermesDown() || !isLibrarySong(song))
        return false;
    const hit = known.get(keyOf(song));
    return !hit || (hit.db === null && Date.now() - hit.at > ASK_AGAIN_MS);
};

const getJson = async (url: string, ms = 8000) => {
    const ac = new AbortController();
    const t = window.setTimeout(() => ac.abort(), ms);
    try {
        return await fetch(url, { cache: 'no-store', signal: ac.signal });
    } finally {
        window.clearTimeout(t);
    }
};

// "3.19.0" (or "v3.19") is at least `want`
const atLeast = (version: unknown, want: string) => {
    if (typeof version !== 'string') return false;
    const have = version.replace(/^v/i, '').split(/[.-]/).map(Number);
    const need = want.split('.').map(Number);
    for (let i = 0; i < need.length; i++) {
        const h = Number.isFinite(have[i]) ? have[i] : 0;
        if (h !== need[i]) return h > need[i];
    }
    return true;
};

// Does this Hermes Music measure songs? Told by its version (/api/status answers any page, old Hermes too; an
// unknown address on an old Hermes gives no answer a page can read at all). Asked once per address.
let checking: null | { base: string; done: Promise<boolean> } = null;
const supportOf = (base: string): Promise<boolean> => {
    sameHermes(base);
    const { supported } = useLoudness.getState();
    if (supported !== null) return Promise.resolve(supported);
    if (checking?.base === base) return checking.done;
    const done = getJson(`${base}/api/status`)
        .then(async (res) => {
            if (!res.ok) return null;
            const json = (await res.json().catch(() => null)) as null | { version?: unknown };
            return !!json && atLeast(json.version, LOUD_HERMES);
        })
        .catch(() => {
            noteHermesDown();
            return null;
        })
        .then((ok) => {
            if (checking?.base === base) checking = null;
            if (base !== hermesBase() || ok === null) return false;
            useLoudness.setState({ supported: ok, why: ok ? null : 'old' });
            return ok;
        });
    checking = { base, done };
    return done;
};

// ask about one server's songs (one lookup never mixes servers)
const askServer = async (base: string, server: string, ids: string[]) => {
    const now = Date.now();
    const keys = ids.map((id) => `${server}/${id}`);
    const login = loginOf(getServerById(server));
    keys.forEach((k) => asking.add(k));
    try {
        // (Hermes Music checks the login against the music server: without one there's nothing to ask)
        if (!login) throw new Error('no login');
        const res = await getJson(
            `${base}/api/loudness?ids=${ids.map(encodeURIComponent).join(',')}&${login}`,
        );
        if (!res.ok) throw new Error(`loudness ${res.status}`);
        const body = (await res.json()) as { music?: unknown; songs?: Record<string, unknown> };
        if (base !== hermesBase()) return;
        if (body?.music === false) {
            musicAt = Date.now();
            useLoudness.setState({ supported: false, why: 'music' });
            return;
        }
        const songs = body?.songs && typeof body.songs === 'object' ? body.songs : {};
        ids.forEach((id, i) => known.set(keys[i], { at: now, db: evenOutDb(songs[id]) ?? null }));
    } catch (error) {
        // (no answer at all, or none in time: Hermes Music is out of reach)
        if (error instanceof TypeError || (error as Error)?.name === 'AbortError') noteHermesDown();
        if (base === hermesBase()) for (const k of keys) known.set(k, { at: now, db: null });
    } finally {
        keys.forEach((k) => asking.delete(k));
        answered();
    }
};

const flush = async () => {
    timer = 0;
    const base = hermesBase();
    if (!base) return pending.clear();
    if (!(await supportOf(base))) return pending.clear();
    // one lookup per server, BATCH songs at most each
    const byServer = new Map<string, string[]>();
    for (const [key, { id, server }] of pending) {
        const ids = byServer.get(server) ?? [];
        if (ids.length >= BATCH) continue;
        ids.push(id);
        byServer.set(server, ids);
        pending.delete(key);
    }
    if (pending.size) timer = window.setTimeout(flush, 0);
    await Promise.all([...byServer].map(([server, ids]) => askServer(base, server, ids)));
};

// ask Hermes Music about these songs (the one playing and the next few), in one go per server
export const wantLoudness = (songs: (null | QueueSong | undefined)[]) => {
    const base = hermesBase();
    if (!base) return;
    sameHermes(base);
    if (useLoudness.getState().supported === false) return;
    for (const song of songs) {
        if (!mayLearn(song) || !song) continue;
        const key = keyOf(song);
        if (asking.has(key)) continue;
        pending.set(key, { id: song.id, server: song._serverId });
    }
    if (pending.size && !timer) timer = window.setTimeout(flush, 50);
};

// find out whether this Hermes Music measures songs (for the settings, and the iPhone's louder copies)
export const checkLoudSupport = () => {
    const base = hermesBase();
    if (base) supportOf(base).catch(() => undefined);
};
