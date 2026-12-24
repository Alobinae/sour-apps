import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
    type KeyboardEvent,
    memo,
    type MouseEvent,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';

import styles from './library-page.module.css';

import { api } from '/@/renderer/api';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useSearchTermFilter } from '/@/renderer/features/shared/hooks/use-search-term-filter';
import {
    plural,
    SailPlayButtons,
    SailSearch,
    SailToolbar,
} from '/@/renderer/features/shared/sail/sail-list';
import shared from '/@/renderer/features/shared/sail/sail-list.module.css';
import {
    addedAt,
    byText,
    clock,
    fetchVersionSongs,
    INSTRUMENTAL_SEARCHES,
    isInstrumentalSong,
    isInstrumentalVersion,
    lookAgainForSongs,
    type PlayRow,
    playRows,
    useVersionedSongs,
    useVersionSongs,
    withoutMarker,
} from '/@/renderer/features/sour/library/library-data';
import {
    Empty,
    LibraryPage,
    RoundTool,
    SongCover,
    SortPill,
    useShownCount,
    useUrlChoice,
} from '/@/renderer/features/sour/library/library-page';
import { songKeysFor } from '/@/renderer/features/sour/versions/version-keys';
import {
    loadVersions,
    ORIGINAL,
    type SongVersion,
    useLoaded,
    type VersionedSong,
} from '/@/renderer/features/sour/versions/versions';
import { useCurrentServer, usePlayerSong } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem, type Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

/*
 * (0.17) Library > Instrumentals: the songs with no singing, in one list. Two kinds of rows: instrumental
 * versions of a song (kept by Hermes Music under the song; the row plays the song in that version) and songs
 * in the library that are instrumentals themselves (their title or album says so: "Instrumental", "Off
 * vocal", "Karaoke"...). The music server is asked for each of those words a page at a time, and every answer
 * is checked here because its search is loose.
 */

const SORTS = [
    { label: 'Title', value: '' },
    { label: 'Artist', value: 'artist' },
    { label: 'Recently added', value: 'recent' },
];

// how many songs one question to the music server brings, and how many questions are asked without being
// told to (a big library with many near-misses could go on for a long time)
const PAGE = 200;
const ROUNDS = 12;

interface Asked {
    // how many songs the server sent (a full page: there may be more)
    got: number;
    songs: Song[];
}
type Cursor = { start: number; term: number };

const useLibraryInstrumentals = (serverId: string) =>
    useInfiniteQuery({
        enabled: !!serverId,
        getNextPageParam: (last: Asked, _all: Asked[], at: Cursor): Cursor | undefined => {
            if (last.got >= PAGE) return { start: at.start + PAGE, term: at.term };
            return at.term + 1 < INSTRUMENTAL_SEARCHES.length
                ? { start: 0, term: at.term + 1 }
                : undefined;
        },
        initialPageParam: { start: 0, term: 0 } as Cursor,
        queryFn: async ({ pageParam, signal }): Promise<Asked> => {
            const found = await api.controller.search({
                apiClientProps: { serverId, signal },
                query: {
                    albumArtistLimit: 0,
                    albumArtistStartIndex: 0,
                    albumLimit: 0,
                    albumStartIndex: 0,
                    query: INSTRUMENTAL_SEARCHES[pageParam.term],
                    songLimit: PAGE,
                    songStartIndex: pageParam.start,
                },
            });
            const songs = found?.songs ?? [];
            return { got: songs.length, songs: songs.filter(isInstrumentalSong) };
        },
        queryKey: ['sour-library-instrumentals', serverId],
        staleTime: 5 * 60000,
    });

interface Row {
    added: number;
    artist: string;
    entry?: VersionedSong;
    key: string;
    seconds: number;
    song?: Song;
    title: string;
    v?: SongVersion;
    // where it comes from: "Version of <song>", or the album of a library song
    where: string;
}

const sorted = (rows: Row[], sort: string) => {
    const list = [...rows];
    if (sort === 'artist')
        return list.sort((a, b) => byText(a.artist, b.artist) || byText(a.title, b.title));
    if (sort === 'recent')
        return list.sort((a, b) => b.added - a.added || byText(a.title, b.title));
    return list.sort((a, b) => byText(a.title, b.title) || byText(a.artist, b.artist));
};

const toPlay = (row: Row): null | PlayRow =>
    row.song ? { song: row.song, version: row.v?.id } : null;

// (memo: a lookup that finishes re-renders only its own row; song is the looked-up library song, or the row's)
const InstrumentalRow = memo(function InstrumentalRow({
    failed,
    missing,
    onPlay,
    row: plainRow,
    serverId,
    song,
}: {
    failed: boolean;
    missing: boolean;
    onPlay: (row: Row) => void;
    row: Row;
    serverId: string;
    song?: Song;
}) {
    const row =
        plainRow.entry && song
            ? { ...plainRow, artist: song.artistName || plainRow.artist, song }
            : plainRow;
    const { v } = row;
    const playing = usePlayerSong();
    const loaded = useLoaded((s) => (playing?._uniqueId ? s.v[playing._uniqueId] : undefined));
    const on = !!song && playing?.id === song.id && (loaded ?? ORIGINAL) === (v ? v.id : ORIGINAL);
    const play = () => song && onPlay(row);
    const menu = (e: MouseEvent<HTMLElement>) => {
        // (a version has no menu of its own; its song's is on the Versions page and everywhere the song is)
        if (!song || v) return;
        e.preventDefault();
        ContextMenuController.call({ cmd: { items: [song], type: LibraryItem.SONG }, event: e });
    };
    const key = (e: KeyboardEvent<HTMLElement>) => {
        if (e.key !== 'Enter' || e.target !== e.currentTarget) return;
        e.preventDefault();
        play();
    };
    const length = clock(row.seconds);
    return (
        <li
            aria-disabled={!song}
            className={clsx(styles.row, on && styles.playing, !song && styles.rowOff)}
            onClick={() => {
                // a touch screen has no double-click: a tap plays
                if (window.matchMedia?.('(hover: none)').matches) play();
            }}
            onContextMenu={menu}
            onDoubleClick={play}
            onKeyDown={key}
            tabIndex={song ? 0 : -1}
        >
            <span className={styles.rowArt}>
                <SongCover serverId={serverId} song={song} />
                {song && (
                    <button
                        aria-label={`Play ${row.title}`}
                        className={styles.rowPlay}
                        onClick={(e) => {
                            e.stopPropagation();
                            play();
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                        tabIndex={-1}
                        title={`Play ${row.title}`}
                        type="button"
                    >
                        <Icon icon={on ? 'audioLines' : 'mediaPlay'} size="sm" />
                    </button>
                )}
            </span>
            <span className={styles.text}>
                <span className={styles.rowTitle} title={row.title}>
                    {row.title}
                </span>
                <span className={styles.sub} title={row.artist}>
                    {row.artist}
                </span>
            </span>
            <span
                className={clsx(styles.where, (missing || failed) && styles.missing)}
                title={row.where}
            >
                {missing
                    ? 'Not in the library'
                    : failed
                      ? "Couldn't look it up. Try Look again"
                      : row.where}
            </span>
            <span className={styles.length}>{length}</span>
        </li>
    );
});

const InstrumentalsRoute = () => {
    const serverId = useCurrentServer()?.id || '';
    const player = usePlayer();
    const queryClient = useQueryClient();
    const { searchTerm } = useSearchTermFilter();
    const [sort, setSort] = useUrlChoice('sort');

    // instrumental versions (the list is kept from the app's start; asked again when the page opens)
    useEffect(() => {
        void loadVersions().catch(() => null);
    }, [serverId]);
    const versioned = useVersionedSongs();
    const withInstrumental = versioned.filter((entry) =>
        entry.versions.some(isInstrumentalVersion),
    );

    // instrumental songs of the library
    const library = useLibraryInstrumentals(serverId);
    const [rounds, setRounds] = useState(ROUNDS);
    const asked = library.data?.pages.length ?? 0;
    const { fetchNextPage, hasNextPage, isError, isFetching, isFetchingNextPage, isLoading } =
        library;
    useEffect(() => {
        if (hasNextPage && !isFetching && !isError && asked > 0 && asked < rounds)
            void fetchNextPage();
    }, [asked, fetchNextPage, hasNextPage, isError, isFetching, rounds]);
    const searching =
        isLoading || isFetchingNextPage || (hasNextPage && asked < rounds && !isError);

    const rows: Row[] = [];
    // the keys of songs that have an instrumental version: the same recording found in the library as a
    // song of its own ("Song (Instrumental)") would be there twice
    const versionKeys = new Set<string>();
    for (const entry of withInstrumental) {
        for (const key of entry.keys?.length ? entry.keys : [entry.key]) versionKeys.add(key);
        for (const v of entry.versions.filter(isInstrumentalVersion)) {
            const named = v.label.toLowerCase().includes(entry.title.toLowerCase());
            rows.push({
                added: addedAt(v),
                artist: entry.artist,
                entry,
                key: `v-${v.id}`,
                seconds: v.seconds,
                title: named ? v.label : `${entry.title} (${v.label})`,
                v,
                where: `Version of ${entry.title}`,
            });
        }
    }
    const seen = new Set<string>();
    for (const page of library.data?.pages ?? []) {
        for (const song of page.songs) {
            if (seen.has(song.id)) continue;
            seen.add(song.id);
            const bare = withoutMarker(song.name);
            if (
                bare &&
                bare !== song.name &&
                songKeysFor({ ...song, name: bare }).some((key) => versionKeys.has(key))
            )
                continue;
            const added = song.createdAt ? Date.parse(song.createdAt) : NaN;
            rows.push({
                added: Number.isFinite(added) ? added : 0,
                artist: song.artistName || song.albumArtistName || '',
                key: `s-${song.id}`,
                seconds: (song.duration || 0) / 1000,
                song,
                title: song.name,
                where: song.album || '',
            });
        }
    }

    const words = (searchTerm || '').toLowerCase().split(/\s+/).filter(Boolean);
    const matching = words.length
        ? rows.filter((row) => {
              const text = `${row.title} ${row.artist} ${row.where}`.toLowerCase();
              return words.every((word) => text.includes(word));
          })
        : rows;
    const list = sorted(matching, sort);

    const { sentinel, shown } = useShownCount(list.length, `${sort}|${words.join(' ')}`, 150);

    // The library song of a version row (its cover, and what plays) is looked up for the rows that are shown
    // only: each one is a search on the music server, and a library can have hundreds of these.
    const shownEntries = [
        ...new Set(
            list
                .slice(0, shown)
                .map((row) => row.entry)
                .filter((entry): entry is VersionedSong => !!entry),
        ),
    ];
    const found = useVersionSongs(shownEntries);
    const withSong = (row: Row, songs?: Record<string, Song>): Row => {
        if (!row.entry) return row;
        const song = found[row.entry.key]?.song ?? songs?.[row.entry.key];
        return song ? { ...row, artist: song.artistName || row.artist, song } : row;
    };
    const toPlayAll = (songs?: Record<string, Song>) =>
        list.map((row) => toPlay(withSong(row, songs))).filter((row): row is PlayRow => !!row);

    const playFrom = (row: Row) => {
        const from = toPlay(row);
        if (!from) return;
        // from here, with the rest of the list queued (like a song list): what the page knows by now, so the
        // click plays at once
        playRows(player.addToQueueByData, toPlayAll(), Play.NOW, from);
    };
    // the rows get one click handler that stays the same and plays from the newest list
    const playFromRef = useRef(playFrom);
    useLayoutEffect(() => {
        playFromRef.current = playFrom;
    });
    const onPlayRow = useCallback((row: Row) => playFromRef.current(row), []);

    // Play / Shuffle take the whole list: the songs of the rows further down are looked up first. That can
    // take a while (hundreds of lookups), so the gathering belongs to the list it was pressed on: leaving the
    // page, another sort or other search words call it off, and nothing plays later out of the blue.
    const listKey = `${serverId}|${sort}|${words.join(' ')}`;
    type Gather = { how: Play; key: string; stop: AbortController };
    const gather = useRef<Gather | null>(null);
    const [shownGather, setShownGather] = useState<Gather | null>(null);
    // (a gathering that was called off shows nothing, also while its last lookups are still finishing)
    const gathering = shownGather?.key === listKey && !shownGather.stop.signal.aborted;
    useEffect(
        () => () => {
            gather.current?.stop.abort();
            gather.current = null;
        },
        [listKey],
    );
    const playAll = (how: Play) => {
        // pressed again while gathering: the same button changes nothing (no second gathering); another one
        // (Shuffle after Play) takes its place, and the lookups already answered are not asked twice
        if (gather.current?.how === how) return;
        gather.current?.stop.abort();
        gather.current = null;
        const rest = [
            ...new Set(
                list
                    .map((row) => row.entry)
                    .filter((entry): entry is VersionedSong => !!entry && !found[entry.key]?.song),
            ),
        ];
        if (!rest.length) {
            setShownGather(null);
            playRows(player.addToQueueByData, toPlayAll(), how);
            return;
        }
        const mine: Gather = { how, key: listKey, stop: new AbortController() };
        gather.current = mine;
        setShownGather(mine);
        void fetchVersionSongs(queryClient, serverId, rest, mine.stop.signal)
            .then((songs) => {
                // only the gathering that is still wanted plays
                if (gather.current !== mine || mine.stop.signal.aborted) return;
                playRows(player.addToQueueByData, toPlayAll(songs), how);
            })
            .finally(() => {
                if (gather.current === mine) gather.current = null;
                setShownGather((shown) => (shown === mine ? null : shown));
            });
    };

    const lookedAt = asked * PAGE;
    const note = gathering
        ? 'Getting the list ready…'
        : rows.length
          ? `${plural(rows.length, 'song')}${searching ? ' so far' : ''}`
          : searching
            ? 'Looking…'
            : undefined;

    return (
        <LibraryPage
            actions={
                list.length > 0 ? (
                    <SailPlayButtons
                        onPlay={playAll}
                        working={gathering ? shownGather?.how : undefined}
                    />
                ) : undefined
            }
            note={note}
            title="Instrumentals"
            toolbar={
                <SailToolbar
                    end={
                        <RoundTool
                            busy={isFetching}
                            icon="refresh"
                            label="Look again"
                            onClick={() => {
                                void loadVersions().catch(() => null);
                                void library.refetch();
                                void lookAgainForSongs(queryClient, serverId);
                            }}
                        />
                    }
                >
                    <SortPill onPick={setSort} options={SORTS} value={sort} />
                    <SailSearch placeholder="Search instrumentals" />
                </SailToolbar>
            }
        >
            {!rows.length && searching ? (
                <Empty title="Looking for instrumentals…" />
            ) : !rows.length && isError ? (
                <Empty title="Couldn't look through your library">
                    Check that your music server is on, then look again.
                </Empty>
            ) : !rows.length ? (
                <Empty title="No instrumentals yet">
                    Songs whose title or album says Instrumental, Karaoke or Off vocal show up here,
                    and so do the instrumental versions of your songs.
                </Empty>
            ) : !list.length ? (
                <Empty title="Nothing matches">Try other words, or clear the search.</Empty>
            ) : (
                <div className={styles.listWrap}>
                    <ul className={styles.rows}>
                        {list.slice(0, shown).map((row) => (
                            <InstrumentalRow
                                failed={!!row.entry && !!found[row.entry.key]?.failed}
                                key={row.key}
                                missing={!!row.entry && !!found[row.entry.key]?.missing}
                                onPlay={onPlayRow}
                                row={row}
                                serverId={serverId}
                                song={(row.entry && found[row.entry.key]?.song) || row.song}
                            />
                        ))}
                    </ul>
                    {sentinel}
                    {hasNextPage && !searching && (
                        <div className={styles.more}>
                            <span>
                                {isError
                                    ? 'The music server stopped answering part of the way.'
                                    : `Looked through the first ${lookedAt.toLocaleString()} songs the music server suggested. There may be more.`}
                            </span>
                            <button
                                className={shared.tool}
                                onClick={() => {
                                    setRounds(asked + ROUNDS);
                                    void fetchNextPage();
                                }}
                                type="button"
                            >
                                Keep looking
                            </button>
                        </div>
                    )}
                </div>
            )}
        </LibraryPage>
    );
};

const InstrumentalsRouteWithBoundary = () => (
    <PageErrorBoundary>
        <InstrumentalsRoute />
    </PageErrorBoundary>
);

export default InstrumentalsRouteWithBoundary;
