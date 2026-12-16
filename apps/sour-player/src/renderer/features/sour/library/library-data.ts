import { isCancelledError, type QueryClient, useQueries } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { songKeysFor } from '/@/renderer/features/sour/versions/version-keys';
import {
    dropWaitingPick,
    ROW_VERSION,
    setPick,
    type SongVersion,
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

// one shared collator: localeCompare with options builds one on every call, which is slow on big lists
const textCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export const byText = (a?: null | string, b?: null | string) =>
    textCollator.compare(a || '', b || '');

// ---------- instrumentals ----------

// The usual ways a title, an album or a version's name says "nobody sings here", as whole words. (No
// lookbehind: older iPhones can't read one.)
const MARKERS =
    'instrumentals?|inst\\.?|off[\\s-]?vocals?|karaoke|backing[\\s-]?tracks?|no[\\s-]?vocals?|without[\\s-]vocals?';
const MARKED = new RegExp(`(^|[^\\p{L}\\p{N}])(${MARKERS})(?![\\p{L}\\p{N}])`, 'iu');
// the marker with the filler word that often follows it ("Instrumental Version", "Karaoke Mix")
const MARKED_ALL = new RegExp(
    `(^|[^\\p{L}\\p{N}])(${MARKERS})(?:[\\s-]+(?:version|ver\\.?|mix|edit|track))?(?![\\p{L}\\p{N}])`,
    'giu',
);
const BRACKETS = /\s*[([][^()[\]]*[)\]]/g;
const DASH = /\s+[-–—]\s+/;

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

// The title without its "(Instrumental)" (to see whether the same recording is already a version of a song).
// The whole bracket or " - ..." part that holds the marker goes ("(Instrumental Version)", "- Karaoke Mix"):
// what is left of one ("( Version)") would no longer read as the song's title. A bare word goes alone.
export const withoutMarker = (title: string) => {
    const parts = title
        .replace(BRACKETS, (part) => (saysInstrumental(part) ? '' : part))
        .split(DASH);
    const kept = parts.filter((part, i) => i === 0 || !saysInstrumental(part));
    return kept
        .join(' - ')
        .replace(MARKED_ALL, '$1 ')
        .replace(/\s{2,}/g, ' ')
        .trim();
};

// the kinds that occur in a list of versions, in the app's usual order
export const kindsIn = (versions: SongVersion[], order: VersionKind[]) => {
    const have = new Set(versions.map((v) => v.kind).filter(Boolean));
    return order.filter((kind) => have.has(kind));
};

// ---------- the library song of a versions entry ----------

// Hermes Music keeps a song's versions under the song's name (artist + title), not under the music server's
// id. A heart on one of its versions remembers the id; otherwise the song is looked up by its title and the
// answers are checked against the entry's keys (the server's search is loose).
// A few at a time: a page can want a hundred of these at once, and a small music server (or a phone) chokes
// on that many searches together.
const AT_ONCE = 4;
let running = 0;
const waiting: (() => void)[] = [];
const inTurn = async <T>(work: () => Promise<T>): Promise<T> => {
    // (a finished lookup hands its place straight to the next in line)
    if (running < AT_ONCE) running += 1;
    else await new Promise<void>((go) => waiting.push(go));
    try {
        return await work();
    } finally {
        const next = waiting.shift();
        if (next) next();
        else running -= 1;
    }
};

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
    // the music server didn't answer (the page's refresh button asks again)
    failed: boolean;
    // looked for and not there: the song isn't in this library
    missing: boolean;
    song?: Song;
}

type Favs = ReturnType<typeof useVersions.getState>['favs'];

const SONG_QUERY = 'sour-library-version-song';

// one lookup, the same for the pages' rows and for Play / Shuffle (kept for half an hour, shared by both pages)
const songQuery = (serverId: string, entry: VersionedSong, favs: Favs) => ({
    gcTime: 60 * 60000,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
        inTurn(() => {
            // the page was left while this one waited for its turn (no throwIfAborted on older iPhones)
            if (signal.aborted) throw new Error('No longer needed');
            return findSong(
                serverId,
                entry,
                (favs[entry.key] || []).find((f) => !!f.song)?.song ?? null,
                signal,
            );
        }),
    queryKey: [SONG_QUERY, serverId, entry.key],
    retry: 1,
    staleTime: 30 * 60000,
});

// The library songs of these entries, by entry key. An entry with no answer yet has no song and isn't
// missing. Pages pass only the entries they show: every entry costs a search on the music server.
export const useVersionSongs = (entries: VersionedSong[]): Record<string, FoundSong> => {
    const serverId = useCurrentServer()?.id || '';
    const favs = useVersions((s) => s.favs);
    const results = useQueries({
        queries: entries.map((entry) => ({
            ...songQuery(serverId, entry, favs),
            enabled: !!serverId,
        })),
    });
    const out: Record<string, FoundSong> = {};
    entries.forEach((entry, i) => {
        const result = results[i];
        out[entry.key] = {
            failed: !!result && result.isError && !result.data,
            missing: !!result && result.isSuccess && !result.data,
            song: result?.data ?? undefined,
        };
    });
    return out;
};

// The library songs of entries a page isn't showing yet (Play / Shuffle of a whole list), by entry key. Uses
// the answers the page already has; one that can't be found or doesn't answer is left out.
//
// stop: the list is no longer wanted (the page was left, sorted or searched differently, or Play was pressed
// again). No more lookups are started then, and the caller must not play what comes back (it isn't the whole
// list). The few that are under way finish: their answers are kept for the page.
export const fetchVersionSongs = async (
    client: QueryClient,
    serverId: string,
    entries: VersionedSong[],
    stop?: AbortSignal,
): Promise<Record<string, Song>> => {
    const out: Record<string, Song> = {};
    if (!serverId) return out;
    const favs = useVersions.getState().favs;
    const look = async (entry: VersionedSong): Promise<null | Song> => {
        // A lookup is shared with the page's rows, and is called off when the last row showing it goes (the
        // list was scrolled back, searched...). That is not "not found": ask again, a few times at most.
        for (let tries = 0; tries < 4 && !stop?.aborted; tries += 1) {
            try {
                return await client.fetchQuery(songQuery(serverId, entry, favs));
            } catch (e) {
                if (!isCancelledError(e)) return null;
            }
        }
        return null;
    };
    // a few at a time from here as well, so that stopping leaves hundreds of them unasked, not waiting in line
    let next = 0;
    const worker = async () => {
        while (next < entries.length && !stop?.aborted) {
            const entry = entries[next];
            next += 1;
            const song = await look(entry);
            if (song) out[entry.key] = song;
        }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, entries.length) }, worker));
    return out;
};

// The page's refresh button: ask again for the songs that got no answer or weren't found (one may have been
// added to the library since).
export const lookAgainForSongs = (client: QueryClient, serverId: string) =>
    client.refetchQueries({
        predicate: (query) => !query.state.data,
        queryKey: [SONG_QUERY, serverId],
    });

// ---------- playing ----------

export interface PlayRow {
    song: Song;
    // the version this row plays its song in (nothing: the song as the app would play it anyway)
    version?: string;
}

// What a row's queue item is told apart by: "<this play>|<the row's place in the list>". The queue copies a
// song with everything on it, so the mark is still there on the queue item, whatever order the items end up
// in (shuffle) and whichever were left out (the player's filters).
const MARK = '_libraryRow';
let plays = 0;

type AddToQueue = (
    data: Song[],
    type: Play,
    playSongId?: string,
    contextPlaylistId?: null | string,
    skipConfirmation?: boolean,
    noVersionPrompt?: boolean,
    onAdded?: () => void,
) => void;

// Play a list of rows: the whole list (Play, Shuffle, Play next...), or from one row with the rest queued.
// A row that names a version starts its song in that version; a plain library song that has versions asks
// which one, like in any song list.
//
// The version travels on the song itself (ROW_VERSION, read by pickFor in versions.ts): a speaker (DLNA) and
// mpv ask for a song's address while the queue is still adding it, so anything said after the add comes too
// late for the first song. Being on the song, it is there for every song of the list, in whatever order they
// come up. And nothing is set up outside the songs: the app may first ask whether to replace the queue, and
// a "no" leaves no version waiting for the next time the song is played.
export const playRows = (add: AddToQueue, rows: PlayRow[], how: Play, from?: PlayRow) => {
    if (!rows.length) return;
    plays += 1;
    const mark = `${Date.now().toString(36)}${plays}`;
    const start = from
        ? rows.findIndex((row) => row.song.id === from.song.id && row.version === from.version)
        : -1;
    const onAdded = () => {
        const state = usePlayerStoreBase.getState();
        let startUid: string | undefined;
        for (const uid of state.queue.default) {
            const item = state.queue.songs[uid] as undefined | { [MARK]?: string };
            const [play, at] = (item?.[MARK] || '').split('|');
            if (play !== mark) continue;
            const row = rows[Number(at)];
            // Written down per queue item as well: when a song's details are refreshed while it plays, the
            // queue rebuilds every item of that song from the music server's answer, and the marks are gone
            if (row?.version) setPick(uid, row.version);
            if (Number(at) === start) startUid = uid;
        }
        // The queue starts the first item with the clicked song's id. When a song is in the list twice (two
        // versions of it), that can be the other row: start the one that was clicked.
        if (how === Play.NOW && startUid && state.getCurrentSong()?._uniqueId !== startUid)
            state.mediaPlay(startUid);
    };
    dropWaitingPick();
    add(
        rows.map((row, i) => ({
            ...row.song,
            [MARK]: `${mark}|${i}`,
            // (always set: a row without a version must not carry one its song object picked up elsewhere)
            [ROW_VERSION]: row.version,
        })),
        how,
        from?.song.id,
        null,
        false,
        !from || !!from.version,
        onAdded,
    );
};
