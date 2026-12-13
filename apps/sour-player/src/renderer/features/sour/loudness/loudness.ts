import { create } from 'zustand';

import { hermesBase } from '/@/renderer/features/sour/podcasts/podcast-id';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { QueueSong, ServerType } from '/@/shared/types/domain-types';

// Sour Player 0.17: Even out quiet songs, and Boost. Hermes Music measures how loud each song of the library is
// (GET /api/loudness?ids=a,b,c). A quiet song is played louder by the difference to the usual level, plus the
// boost picked in the settings. Computers and Android do it in the player (a gain, then a limiter, see level.ts);
// iPhones can't change the sound in the app, so they play a louder copy Hermes Music makes (see loud-copy.ts).

// the usual level of today's music (integrated loudness, LUFS): quieter songs are brought up to it
export const TARGET_LUFS = -14;
// a song is never raised by more than this (a very quiet recording would turn into noise)
export const MAX_EVEN_DB = 9;
// and the whole raise (even out and boost) stays below this
export const MAX_TOTAL_DB = 18;
// a song Hermes hadn't measured yet (or a lookup that failed) is asked about again after this long, no sooner
const ASK_AGAIN_MS = 2 * 60 * 1000;
// how many songs one lookup asks about
const BATCH = 40;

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

// the whole raise for a song: even out (when on and known) plus the boost
export const totalDb = (even: number | undefined, evenOut: boolean, boost: number) =>
    clamp((evenOut ? (even ?? 0) : 0) + (boost || 0), 0, MAX_TOTAL_DB);

export const levelSettings = () => {
    const { boostDb, evenOut } = useSettingsStore.getState().playback;
    return { boost: (boostDb ?? 0) as number, evenOut: evenOut ?? true };
};

// a song of the main library (Navidrome / OpenSubsonic): podcasts, radio, files on this device and Hermes-only
// items have ids of their own (with a "kind:" in front) and aren't measured
export const isLibrarySong = (song?: null | QueueSong): song is QueueSong =>
    !!song?.id &&
    !!song._serverId &&
    !song.id.includes(':') &&
    (song._serverType === ServerType.NAVIDROME || song._serverType === ServerType.SUBSONIC);

interface LoudnessState {
    // bumped whenever an answer arrives (what reads gainFor redraws)
    n: number;
    // this Hermes Music knows /api/loudness (and /api/loud): null until asked
    supported: boolean | null;
}
export const useLoudness = create<LoudnessState>(() => ({ n: 0, supported: null }));

// even-out dB per song id; null: asked, nothing yet (asked again after ASK_AGAIN_MS)
const known = new Map<string, { at: number; db: null | number }>();
const pending = new Set<string>();
const asking = new Set<string>();
let timer = 0;
// the Hermes address the answers are from (another address starts over)
let from = '';
// (an older Hermes Music without the lookup: not asked again this session)
let off = '';
// when Hermes Music couldn't be reached: nothing waits for it for a minute (see loud-copy)
let downAt = 0;
const listeners = new Set<() => void>();

export const hermesDown = () => Date.now() - downAt < 60 * 1000;
export const noteHermesDown = () => {
    downAt = Date.now();
};

const sameHermes = (base: string) => {
    if (base === from) return;
    from = base;
    known.clear();
    useLoudness.setState({ supported: off === base ? false : null });
};

const answered = () => {
    useLoudness.setState((s) => ({ n: s.n + 1 }));
    listeners.forEach((fn) => fn());
};

// the even-out dB for a song (undefined: not known)
export const gainFor = (songId: string): number | undefined => {
    const hit = known.get(songId);
    return hit?.db ?? undefined;
};

// has Hermes Music answered for this song (also "not measured")?
export const isKnown = (songId: string) => known.has(songId);

// can a song's loudness still come (Hermes known, reachable, with the lookup, not asked in vain just now)?
export const mayLearn = (song?: null | QueueSong) => {
    const base = hermesBase();
    if (!base || off === base || hermesDown() || !isLibrarySong(song)) return false;
    const hit = known.get(song.id);
    return !hit || (hit.db === null && Date.now() - hit.at > ASK_AGAIN_MS);
};

// a promise for "this song's loudness is in (or isn't coming)", at most `ms` long
export const whenKnown = (songId: string, ms: number) =>
    new Promise<void>((resolve) => {
        if (known.has(songId)) return resolve();
        const done = () => {
            if (!known.has(songId) && !(off && off === hermesBase())) return;
            listeners.delete(done);
            window.clearTimeout(t);
            resolve();
        };
        const t = window.setTimeout(() => {
            listeners.delete(done);
            resolve();
        }, ms);
        listeners.add(done);
    });

// an older Hermes Music: no such address, or a page instead of an answer (not a server error: that's asked again)
const oldHermes = (res: Response) =>
    res.status === 404 ||
    res.status === 405 ||
    (res.ok && !(res.headers.get('content-type') ?? '').toLowerCase().includes('json'));

const getJson = async (url: string, ms = 8000) => {
    const ac = new AbortController();
    const t = window.setTimeout(() => ac.abort(), ms);
    try {
        return await fetch(url, { signal: ac.signal });
    } finally {
        window.clearTimeout(t);
    }
};

const flush = async () => {
    timer = 0;
    const base = hermesBase();
    const ids = [...pending].slice(0, BATCH);
    ids.forEach((id) => pending.delete(id));
    if (pending.size) timer = window.setTimeout(flush, 0);
    if (!base || !ids.length || off === base) return;
    sameHermes(base);
    ids.forEach((id) => asking.add(id));
    const now = Date.now();
    try {
        const res = await getJson(
            `${base}/api/loudness?ids=${ids.map(encodeURIComponent).join(',')}`,
        );
        if (oldHermes(res)) {
            off = base;
            useLoudness.setState({ supported: false });
            return;
        }
        if (!res.ok) throw new Error(`loudness ${res.status}`);
        const body = (await res.json()) as Record<string, unknown> & { songs?: unknown };
        const list = (body?.songs && typeof body.songs === 'object' ? body.songs : body) as Record<
            string,
            unknown
        >;
        if (base !== hermesBase()) return;
        for (const id of ids) known.set(id, { at: now, db: evenOutDb(list?.[id]) ?? null });
        useLoudness.setState({ supported: true });
    } catch (error) {
        // (no answer at all, or none in time: Hermes Music is out of reach)
        if (error instanceof TypeError || (error as Error)?.name === 'AbortError') noteHermesDown();
        if (base === hermesBase()) for (const id of ids) known.set(id, { at: now, db: null });
    } finally {
        ids.forEach((id) => asking.delete(id));
        answered();
    }
};

// ask Hermes Music about these songs (the one playing and the next few), in one go
export const wantLoudness = (songs: (null | QueueSong | undefined)[]) => {
    const base = hermesBase();
    if (!base || off === base) return;
    sameHermes(base);
    for (const song of songs) {
        if (!mayLearn(song) || asking.has(song!.id)) continue;
        pending.add(song!.id);
    }
    if (pending.size && !timer) timer = window.setTimeout(flush, 50);
};

// does this Hermes Music have the louder copies at all? (asked once, for the settings on iPhones)
let checking = '';
export const checkLoudSupport = () => {
    const base = hermesBase();
    if (!base) return;
    sameHermes(base);
    if (useLoudness.getState().supported !== null || checking === base) return;
    checking = base;
    getJson(`${base}/api/loudness?ids=`)
        .finally(() => {
            if (checking === base) checking = '';
        })
        .then((res) => {
            if (base !== hermesBase()) return;
            if (oldHermes(res)) {
                off = base;
                useLoudness.setState({ supported: false });
            } else if (res.status < 500) useLoudness.setState({ supported: true });
        })
        .catch(() => undefined);
};
