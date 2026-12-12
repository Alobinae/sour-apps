import { useQueries } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { songKeysFor } from '/@/renderer/features/sour/versions/version-keys';
import {
    setPick,
    type SongVersion,
    startWithVersion,
    useVersions,
    useVersionsReady,
    type VersionedSong,
    type VersionKind,
} from '/@/renderer/features/sour/versions/versions';
import { useCurrentServer } from '/@/renderer/store';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { type Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

/*
 * (0.17) What the two new Library pages share (Instrumentals and Versions): the list of songs that have
 * versions, finding the library song a versions entry belongs to (for its cover and to play it), the words
 * that mark an instrumental, and starting a list where some songs play in a picked version.
 */

// ---------- the songs that have versions ----------

// every song with versions, once each (the store keeps a song under each of its keys). Nothing while the saved
// list belongs to another music server or Hermes Music
export const useVersionedSongs = (): VersionedSong[] => {
    const byKey = useVersions((s) => s.byKey);
    const ready = useVersionsReady();
    if (!ready) return [];
    return [...new Set(Object.values(byKey))].filter((entry) => entry.versions?.length > 0);
};

// when a version was added (0 when Hermes Music doesn't say)
export const addedAt = (v: Pick<SongVersion, 'at'>) => {
    const t = v.at ? Date.parse(v.at) : NaN;
    return Number.isFinite(t) ? t : 0;
};

// "3:07" from seconds ('' when the length isn't known)
export const clock = (seconds: number) => {
    if (!(seconds > 0)) return '';
    const s = Math.round(seconds);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rest = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
};

export const byText = (a?: null | string, b?: null | string) =>
    (a || '').localeCompare(b || '', undefined, { numeric: true, sensitivity: 'base' });

// ---------- instrumentals ----------

// The usual ways a title, an album or a version's name says "nobody sings here", as whole words. (No
// lookbehind: older iPhones can't read one.)
const MARKERS =
    'instrumentals?|inst\\.?|off[\\s-]?vocals?|karaoke|backing[\\s-]?tracks?|no[\\s-]?vocals?|without[\\s-]vocals?';
const MARKED = new RegExp(`(^|[^\\p{L}\\p{N}])(${MARKERS})(?![\\p{L}\\p{N}])`, 'iu');
const MARKED_ALL = new RegExp(`(^|[^\\p{L}\\p{N}])(${MARKERS})(?![\\p{L}\\p{N}])`, 'giu');

export const saysInstrumental = (text?: null | string) => !!text && MARKED.test(text);

// what to ask the music server for: its search is loose (and differs between servers), so every answer is
// checked with saysInstrumental afterwards. The widest word comes last
export const INSTRUMENTAL_SEARCHES = [
    'instrumental',
    'off vocal',
    'off-vocal',
    'karaoke',
    'backing track',
    'no vocals',
    'without vocals',
    'inst',
];

// a song in the library that is an instrumental itself: its title or its album says so
export const isInstrumentalSong = (song: Pick<Song, 'album' | 'name'>) =>
    saysInstrumental(song.name) || saysInstrumental(song.album);

// Hermes Music 3.18+ says what kind a version is, and its answer wins (null too: nothing in particular). An
// older Hermes Music sends no kind at all: then the version's name says
export const isInstrumentalVersion = (v: Pick<SongVersion, 'kind' | 'label'>) =>
    v.kind === undefined ? saysInstrumental(v.label) : v.kind === 'instrumental';

// the title without its "(Instrumental)" (to see whether the same recording is already a version of a song)
export const withoutMarker = (title: string) => title.replace(MARKED_ALL, '$1 ').trim();

// the kinds that occur in a list of versions, in the app's usual order
export const kindsIn = (versions: SongVersion[], order: VersionKind[]) => {
    const have = new Set(versions.map((v) => v.kind).filter(Boolean));
    return order.filter((kind) => have.has(kind));
};

// ---------- the library song of a versions entry ----------

// Hermes Music keeps a song's versions under the song's name (artist + title), not under the music server's
// id. A heart on one of its versions remembers the id; otherwise the song is looked up by its title and the
// answers are checked against the entry's keys (the server's search is loose).
const findSong = async (
    serverId: string,
    entry: VersionedSong,
    knownId: null | string,
    signal: AbortSignal,
): Promise<null | Song> => {
    const keys = new Set(entry.keys?.length ? entry.keys : [entry.key]);
    const fits = (song: Song) => songKeysFor(song).some((key) => keys.has(key));
    if (knownId) {
        const known = await api.controller
            .getSongDetail({ apiClientProps: { serverId, signal }, query: { id: knownId } })
            .catch(() => null);
        if (known && fits(known)) return known;
    }
    const asked = [entry.title, `${entry.title} ${entry.artist}`.trim()].filter(
        (words, i, all) => !!words && all.indexOf(words) === i,
    );
    for (const words of asked) {
        const found = await api.controller.search({
            apiClientProps: { serverId, signal },
            query: {
                albumArtistLimit: 0,
                albumArtistStartIndex: 0,
                albumLimit: 0,
                albumStartIndex: 0,
                query: words,
                songLimit: 30,
                songStartIndex: 0,
            },
        });
        const hit = (found?.songs ?? []).find(fits);
        if (hit) return hit;
    }
    return null;
};

export interface FoundSong {
    // looked for and not there: the song isn't in this library
    missing: boolean;
    song?: Song;
}

// the library songs of these entries, by entry key (kept for half an hour, shared by both pages). An entry
// with no answer yet has no song and isn't missing
export const useVersionSongs = (entries: VersionedSong[]): Record<string, FoundSong> => {
    const serverId = useCurrentServer()?.id || '';
    const favs = useVersions((s) => s.favs);
    const results = useQueries({
        queries: entries.map((entry) => ({
            enabled: !!serverId,
            gcTime: 60 * 60000,
            queryFn: ({ signal }: { signal: AbortSignal }) =>
                findSong(
                    serverId,
                    entry,
                    (favs[entry.key] || []).find((f) => !!f.song)?.song ?? null,
                    signal,
                ),
            queryKey: ['sour-library-version-song', serverId, entry.key],
            retry: 1,
            staleTime: 30 * 60000,
        })),
    });
    const out: Record<string, FoundSong> = {};
    entries.forEach((entry, i) => {
        const result = results[i];
        out[entry.key] = {
            missing: !!result && result.isSuccess && !result.data,
            song: result?.data ?? undefined,
        };
    });
    return out;
};

// ---------- playing ----------

export interface PlayRow {
    song: Song;
    // the version this row plays its song in (nothing: the song as the app would play it anyway)
    version?: string;
}

// Which version each queue item plays is decided per queue item (setPick in versions.ts), and the queue gives
// its items their ids. So the rows' versions wait here until the new items are in the queue (which can take a
// moment: the app may first ask whether to replace the queue) and are handed over then, before the player
// loads them.
const pickWhenQueued = (rows: PlayRow[]) => {
    const wanted = new Map<string, string[]>();
    for (const row of rows) {
        if (!row.version) continue;
        wanted.set(row.song.id, [...(wanted.get(row.song.id) || []), row.version]);
    }
    if (!wanted.size) return;
    const before = new Set(usePlayerStoreBase.getState().queue.default);
    let stop: () => void = () => undefined;
    const timer = window.setTimeout(() => stop(), 60000);
    stop = usePlayerStoreBase.subscribe((state) => {
        let any = false;
        for (const uid of state.queue.default) {
            if (before.has(uid)) continue;
            const item = state.queue.songs[uid];
            const versions = item && wanted.get(item.id);
            if (!versions?.length) continue;
            // the same song twice (two versions of it in the list): one each, in order
            setPick(uid, versions.length > 1 ? versions.shift()! : versions[0]);
            before.add(uid);
            any = true;
        }
        if (any) {
            window.clearTimeout(timer);
            stop();
        }
    });
};

type AddToQueue = (
    data: Song[],
    type: Play,
    playSongId?: string,
    contextPlaylistId?: null | string,
    skipConfirmation?: boolean,
    noVersionPrompt?: boolean,
) => void;

// Play a list of rows: the whole list (Play, Shuffle, Play next...), or from one row with the rest queued.
// A row that names a version starts its song in that version, the way the version picker does; a plain
// library song that has versions asks which one, like in any song list.
export const playRows = (add: AddToQueue, rows: PlayRow[], how: Play, from?: PlayRow) => {
    if (!rows.length) return;
    pickWhenQueued(rows);
    const first = from ?? (how === Play.NOW ? rows[0] : undefined);
    if (first?.version) startWithVersion(first.song.id, first.version);
    add(
        rows.map((row) => row.song),
        how,
        from?.song.id,
        null,
        false,
        !from || !!from.version,
    );
};
