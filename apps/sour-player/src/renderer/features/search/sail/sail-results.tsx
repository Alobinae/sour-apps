import { openContextModal } from '@mantine/modals';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Command } from 'cmdk';
import formatDuration from 'format-duration';
import { nanoid } from 'nanoid/non-secure';
import { type RefObject, useLayoutEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { createSearchParams, generatePath, useNavigate } from 'react-router';

import styles from './sail-search.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { searchQueries } from '/@/renderer/features/search/api/search-api';
import { matches, type SailAction } from '/@/renderer/features/search/sail/sail-actions';
import { quiet, Rows, Section, Tiles } from '/@/renderer/features/search/sail/sail-parts';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import {
    type Album,
    type AlbumArtist,
    type ExplicitStatus,
    LibraryItem,
    type Playlist,
    PlaylistListSort,
    type Song,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

// what the chips under the field show
export type Scope = 'albums' | 'all' | 'artists' | 'playlists' | 'songs';

// How many of each kind one search asks for: a taste of everything under "All", one long list under a chip
const LIMITS: Record<Scope, { albums: number; artists: number; songs: number }> = {
    albums: { albums: 30, artists: 0, songs: 0 },
    all: { albums: 12, artists: 10, songs: 5 },
    artists: { albums: 0, artists: 30, songs: 0 },
    playlists: { albums: 0, artists: 0, songs: 0 },
    songs: { albums: 0, artists: 0, songs: 30 },
};

const PLAYLISTS_IN_ALL = 4;

// the last row, which opens the full search page with what is typed
const SEARCH_ROW = 'search-for-typed';

// which list of the search page the last row opens
const PAGE: Record<Scope, LibraryItem> = {
    albums: LibraryItem.ALBUM,
    all: LibraryItem.SONG,
    artists: LibraryItem.ALBUM_ARTIST,
    playlists: LibraryItem.SONG,
    songs: LibraryItem.SONG,
};

interface SailResultsProps {
    act: (action: SailAction) => void;
    close: () => void;
    commands: SailAction[];
    // true once the person moved the selection themselves (arrows, pointer) for the text on show
    movedRef: RefObject<boolean>;
    places: SailAction[];
    // what is typed right now (places, commands and playlists follow it at once)
    q: string;
    scope: Scope;
    select: (value: string) => void;
    // the row that is selected right now
    selected: string;
    // what the library was asked for (a moment behind the typing)
    term: string;
}

type Top =
    | { item: Album; kind: 'album' }
    | { item: AlbumArtist; kind: 'artist' }
    | { item: Playlist; kind: 'playlist' }
    | { item: Song; kind: 'song' };

// What shows once something is typed: the best match as a card, songs as rows, albums and artists as
// covers, playlists, then the places and commands with those words in them, and a last row that
// opens the full search page with the typed text.
export const SailResults = ({
    act,
    close,
    commands,
    movedRef,
    places,
    q,
    scope,
    select,
    selected,
    term,
}: SailResultsProps) => {
    const navigate = useNavigate();
    const server = useCurrentServer();
    const serverId = server?.id;
    const { addToQueueByData, addToQueueByFetch } = usePlayer();

    const limits = LIMITS[scope];
    const library = scope !== 'playlists';
    const withPlaylists = scope === 'all' || scope === 'playlists';

    const search = useQuery({
        ...searchQueries.search({
            query: {
                albumArtistLimit: limits.artists,
                albumArtistStartIndex: 0,
                albumLimit: limits.albums,
                albumStartIndex: 0,
                query: term,
                songLimit: limits.songs,
                songStartIndex: 0,
            },
            serverId: serverId ?? '',
        }),
        enabled: !!serverId && !!term && library,
        // the last results stay (dimmed) while the next ones load, so the sheet doesn't jump
        placeholderData: keepPreviousData,
        staleTime: 30000,
    });

    // The playlists come as one list (the one Home already loaded) and are matched by name here
    const lists = useQuery({
        ...playlistsQueries.list({
            query: {
                sortBy: PlaylistListSort.UPDATED_AT,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId: serverId ?? '',
        }),
        enabled: !!serverId && withPlaylists,
        staleTime: 60000,
    });

    const data = library && term ? search.data : undefined;
    // The library answers a moment after the typing. Until it has answered for exactly what is typed,
    // the rows on show belong to an earlier text: they stay in place (dimmed) so the sheet doesn't
    // jump, but they can't be picked, or Enter would play an answer to the wrong question.
    const stale = !!data && (term !== q || search.isPlaceholderData);
    const failed = library && term === q && search.isError;
    const loading = library && !data && !failed && (term !== q || search.isPending);
    const listsWaiting = withPlaylists && !!serverId && lists.isPending;
    const listsFailed = withPlaylists && lists.isError && !lists.data;

    // Which row is selected. A row the person moved to themselves (arrows, pointer) keeps the
    // selection while it can still be picked: late results must not slip in under an Enter. Otherwise
    // the first row is selected once the results are in, and the list starts at its top. While they
    // are on their way the last row stands in, so Enter opens the search page for what is typed.
    // (cmdk selects the first row that can be picked on every keystroke. With the results still
    // dimmed that is a playlist, a place or a command further down, which nobody chose: this runs
    // again whenever the selection changes and takes it back.)
    const settled = library ? (!!data && !stale) || failed : !listsWaiting;
    const listsData = lists.data;
    // (a new one whenever what is on show changes)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const shown = useMemo(() => ({}), [data, listsData, q, scope, settled, stale]);
    const shownRef = useRef<null | object>(null);
    useLayoutEffect(() => {
        // (looked up on the page, not through a ref from the sheet: that ref is empty for a moment whenever
        // the sheet itself renders again - cmdk hands React a new ref function each time, and this runs
        // between the old one being let go and the new one set. That is every keystroke)
        const list = document.querySelector<HTMLElement>('[cmdk-list][aria-label="Results"]');
        if (!list) return;
        const rows = Array.from(
            list.querySelectorAll<HTMLElement>('[cmdk-item]:not([data-disabled="true"])'),
        );
        const valueOf = (row: HTMLElement) => row.getAttribute('data-value') ?? '';
        if (movedRef.current && rows.some((row) => valueOf(row) === selected)) return;
        const wanted = settled ? rows[0] : rows.find((row) => valueOf(row) === SEARCH_ROW);
        if (!wanted) return;
        // back to the top only when what is shown changed, not when just the selection did (that is
        // cmdk's jump being taken back: the list stays where the person scrolled it)
        if (shownRef.current !== shown) {
            shownRef.current = shown;
            list.scrollTop = 0;
        }
        if (valueOf(wanted) !== selected) {
            // (cmdk scrolled to the row it jumped from: the list goes back up with the selection)
            list.scrollTop = 0;
            select(valueOf(wanted));
        }
    }, [movedRef, select, selected, settled, shown]);

    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const named = (name: string) => words.every((word) => name.toLowerCase().includes(word));

    let songs = scope === 'all' || scope === 'songs' ? (data?.songs ?? []) : [];
    let albums = scope === 'all' || scope === 'albums' ? (data?.albums ?? []) : [];
    let artists = scope === 'all' || scope === 'artists' ? (data?.albumArtists ?? []) : [];
    let playlists = withPlaylists
        ? (lists.data?.items ?? []).filter((playlist) => named(playlist.name))
        : [];
    if (scope === 'all') playlists = playlists.slice(0, PLAYLISTS_IN_ALL);

    // The best match (under "All"): the name that fits the typed words best; artists before albums
    // before songs when they fit equally. It leaves its own group so it is not listed twice.
    let top: null | Top = null;
    if (scope === 'all' && !loading) {
        const typedName = q.toLowerCase();
        const fit = (name: string) => {
            const lower = name.toLowerCase();
            if (lower === typedName) return 3;
            if (lower.startsWith(typedName)) return 2;
            return lower.includes(typedName) ? 1 : 0;
        };
        const candidates: Top[] = [];
        if (artists[0]) candidates.push({ item: artists[0], kind: 'artist' });
        if (albums[0]) candidates.push({ item: albums[0], kind: 'album' });
        if (songs[0]) candidates.push({ item: songs[0], kind: 'song' });
        if (playlists[0]) candidates.push({ item: playlists[0], kind: 'playlist' });

        let best = 0;
        for (const candidate of candidates) {
            const score = fit(candidate.item.name);
            if (score > best) {
                best = score;
                top = candidate;
            }
        }
        // (several words, or a match on something other than the name: most likely a song)
        if (!top) {
            top =
                candidates.find((candidate) => candidate.kind === 'song') ?? candidates[0] ?? null;
        }

        const topId = top?.item.id;
        if (top?.kind === 'song') songs = songs.filter((song) => song.id !== topId);
        if (top?.kind === 'album') albums = albums.filter((album) => album.id !== topId);
        if (top?.kind === 'artist') artists = artists.filter((artist) => artist.id !== topId);
        if (top?.kind === 'playlist') playlists = playlists.filter((list) => list.id !== topId);
    }

    const placesHit = scope === 'all' ? places.filter((place) => matches(place, q)) : [];
    const commandsHit = scope === 'all' ? commands.filter((command) => matches(command, q)) : [];

    const open = (to: string) => {
        navigate(to);
        close();
    };
    const openAlbum = (id: string) =>
        open(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: id }));
    const openArtist = (id: string) =>
        open(generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, { albumArtistId: id }));
    const openPlaylist = (id: string) =>
        open(generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, { playlistId: id }));

    const playSong = (song: Song, type: Play) => addToQueueByData([song], type, song.id);
    const playById = (id: string, itemType: LibraryItem) => {
        if (serverId) addToQueueByFetch(serverId, [id], itemType, Play.NOW);
    };

    // the full search page for one kind, with what is typed
    const seeAll = (itemType: LibraryItem) => () => {
        navigate(
            {
                pathname: generatePath(AppRoute.SEARCH, { itemType }),
                search: createSearchParams({ query: q }).toString(),
            },
            { state: { navigationId: nanoid() } },
        );
        close();
    };
    const seeAllPlaylists = () => {
        navigate({
            pathname: AppRoute.PLAYLISTS,
            search: createSearchParams({ [FILTER_KEYS.SHARED.SEARCH_TERM]: q }).toString(),
        });
        close();
    };

    const found =
        !!top ||
        songs.length + albums.length + artists.length + playlists.length > 0 ||
        placesHit.length + commandsHit.length > 0;

    // (the playlists are one more request: until it has answered, "nothing found" is not known yet)
    const waiting = loading || (listsWaiting && !found);

    const nothing =
        failed || (listsFailed && scope === 'all')
            ? 'The search did not work. Check the connection and try again.'
            : listsFailed
              ? 'The playlists could not be loaded. Check the connection and try again.'
              : scope === 'all'
                ? `Nothing found for "${q}". Check the spelling or try fewer words.`
                : `No ${scope} found for "${q}".`;

    const covers = clsx(styles.strip, scope !== 'all' && styles.wrap);

    // (a playlist as the best match comes from the playlists, which are never behind)
    const topStale = stale && top?.kind !== 'playlist';

    return (
        <div>
            {waiting && <Skeleton scope={scope} />}

            {top && (
                <Section stale={topStale} title="Top result">
                    <TopCard
                        disabled={topStale}
                        onOpen={() => {
                            if (!top) return;
                            if (top.kind === 'song') {
                                playSong(top.item, Play.NOW);
                                close();
                            } else if (top.kind === 'album') openAlbum(top.item.id);
                            else if (top.kind === 'artist') openArtist(top.item.id);
                            else openPlaylist(top.item.id);
                        }}
                        onPlay={() => {
                            if (!top) return;
                            if (top.kind === 'song') playSong(top.item, Play.NOW);
                            else if (top.kind === 'album') playById(top.item.id, LibraryItem.ALBUM);
                            else if (top.kind === 'artist')
                                playById(top.item.id, LibraryItem.ALBUM_ARTIST);
                            else playById(top.item.id, LibraryItem.PLAYLIST);
                            close();
                        }}
                        top={top}
                    />
                </Section>
            )}

            {songs.length > 0 && (
                <Section onSeeAll={seeAll(LibraryItem.SONG)} stale={stale} title="Songs">
                    <div className={styles.rows}>
                        {songs.map((song) => (
                            <SongRow
                                close={close}
                                disabled={stale}
                                key={song.id}
                                onOpenAlbum={() => openAlbum(song.albumId)}
                                onPlay={(type) => playSong(song, type)}
                                song={song}
                            />
                        ))}
                    </div>
                </Section>
            )}

            {albums.length > 0 && (
                <Section onSeeAll={seeAll(LibraryItem.ALBUM)} stale={stale} title="Albums">
                    <div className={covers}>
                        {albums.map((album) => (
                            <Command.Item
                                className={styles.card}
                                disabled={stale}
                                key={album.id}
                                onSelect={() => openAlbum(album.id)}
                                value={`album-${album.id}`}
                            >
                                <Cover
                                    explicitStatus={album.explicitStatus}
                                    id={album.imageId}
                                    itemType={LibraryItem.ALBUM}
                                    src={album.imageUrl}
                                />
                                <span className={styles.cardName} title={album.name}>
                                    {album.name}
                                </span>
                                <span className={styles.cardSub}>
                                    {album.albumArtists.map((artist) => artist.name).join(', ')}
                                </span>
                            </Command.Item>
                        ))}
                    </div>
                </Section>
            )}

            {artists.length > 0 && (
                <Section onSeeAll={seeAll(LibraryItem.ALBUM_ARTIST)} stale={stale} title="Artists">
                    <div className={covers}>
                        {artists.map((artist) => (
                            <Command.Item
                                className={clsx(styles.card, styles.person)}
                                disabled={stale}
                                key={artist.id}
                                onSelect={() => openArtist(artist.id)}
                                value={`artist-${artist.id}`}
                            >
                                <Cover
                                    id={artist.imageId}
                                    itemType={LibraryItem.ALBUM_ARTIST}
                                    round
                                    src={artist.imageUrl}
                                />
                                <span className={styles.cardName} title={artist.name}>
                                    {artist.name}
                                </span>
                            </Command.Item>
                        ))}
                    </div>
                </Section>
            )}

            {playlists.length > 0 && (
                <Section onSeeAll={seeAllPlaylists} title="Playlists">
                    <div className={styles.rows}>
                        {playlists.map((playlist) => (
                            <Command.Item
                                className={styles.song}
                                key={playlist.id}
                                onSelect={() => openPlaylist(playlist.id)}
                                value={`playlist-${playlist.id}`}
                            >
                                <Cover
                                    className={styles.small}
                                    id={playlist.imageId}
                                    itemType={LibraryItem.PLAYLIST}
                                    src={playlist.imageUrl}
                                />
                                <span className={styles.songText}>
                                    <span className={styles.songName}>{playlist.name}</span>
                                    <span className={styles.songSub}>{songCount(playlist)}</span>
                                </span>
                            </Command.Item>
                        ))}
                    </div>
                </Section>
            )}

            {placesHit.length > 0 && (
                <Section title="Jump to">
                    <Tiles act={act} places={placesHit} />
                </Section>
            )}

            {commandsHit.length > 0 && (
                <Section title="Do">
                    <Rows act={act} commands={commandsHit} />
                </Section>
            )}

            {!waiting && !found && <p className={styles.nothing}>{nothing}</p>}

            <div className={clsx(styles.rows, styles.more)}>
                <Command.Item
                    className={styles.row}
                    onSelect={seeAll(PAGE[scope])}
                    value={SEARCH_ROW}
                >
                    <span className={styles.rowIcon}>
                        <Icon icon="search" size={18} />
                    </span>
                    <span className={styles.rowName}>{`Search for "${q}"`}</span>
                    <span className={styles.hint}>Open the search page</span>
                </Command.Item>
            </div>
        </div>
    );
};

const songCount = (playlist: Playlist) => {
    const count = playlist.songCount;
    if (count === null || count === undefined) return 'Playlist';
    return count === 1 ? '1 song' : `${count} songs`;
};

const Cover = ({
    className,
    explicitStatus,
    id,
    itemType,
    round,
    src,
}: {
    className?: string;
    explicitStatus?: ExplicitStatus | null;
    id: null | string;
    itemType: LibraryItem;
    round?: boolean;
    src: null | string;
}) => (
    <span className={clsx(styles.cover, round && styles.round, className)}>
        <ItemImage
            className={styles.coverImage}
            explicitStatus={explicitStatus ?? null}
            id={id}
            itemType={itemType}
            src={src}
            type="table"
        />
    </span>
);

// ---------- the best match: a bigger card with a round play button ----------
const KIND: Record<Top['kind'], string> = {
    album: 'Album',
    artist: 'Artist',
    playlist: 'Playlist',
    song: 'Song',
};

const TopCard = ({
    disabled,
    onOpen,
    onPlay,
    top,
}: {
    disabled: boolean;
    onOpen: () => void;
    onPlay: () => void;
    top: Top;
}) => {
    const by =
        top.kind === 'song'
            ? top.item.artists.map((artist) => artist.name).join(', ')
            : top.kind === 'album'
              ? top.item.albumArtists.map((artist) => artist.name).join(', ')
              : top.kind === 'playlist'
                ? songCount(top.item)
                : '';
    const itemType =
        top.kind === 'song'
            ? LibraryItem.SONG
            : top.kind === 'album'
              ? LibraryItem.ALBUM
              : top.kind === 'artist'
                ? LibraryItem.ALBUM_ARTIST
                : LibraryItem.PLAYLIST;
    const explicitStatus =
        top.kind === 'song' || top.kind === 'album' ? top.item.explicitStatus : null;

    return (
        <Command.Item
            className={styles.best}
            disabled={disabled}
            onSelect={onOpen}
            value={`top-${top.kind}-${top.item.id}`}
        >
            <Cover
                className={styles.big}
                explicitStatus={explicitStatus}
                id={top.item.imageId}
                itemType={itemType}
                round={top.kind === 'artist'}
                src={top.item.imageUrl}
            />
            <span className={styles.bestText}>
                <span className={styles.bestName} title={top.item.name}>
                    {top.item.name}
                </span>
                <span className={styles.bestKind}>
                    {by && top.kind !== 'playlist'
                        ? `${KIND[top.kind]} by ${by}`
                        : by
                          ? `${KIND[top.kind]}, ${by}`
                          : KIND[top.kind]}
                </span>
            </span>
            <button
                aria-label={`Play ${top.item.name}`}
                className={styles.bestPlay}
                onClick={(event) => {
                    event.stopPropagation();
                    onPlay();
                }}
                title="Play"
                type="button"
                {...quiet}
            >
                <Icon icon="mediaPlay" size={20} />
            </button>
        </Command.Item>
    );
};

// ---------- a song: Enter (or a click) plays it; the small buttons show on the selected row ----------
const SongRow = ({
    close,
    disabled,
    onOpenAlbum,
    onPlay,
    song,
}: {
    close: () => void;
    disabled: boolean;
    onOpenAlbum: () => void;
    onPlay: (type: Play) => void;
    song: Song;
}) => {
    const { t } = useTranslation();

    const addToPlaylist = () => {
        close();
        openContextModal({
            innerProps: { songId: [song.id] },
            modal: 'addToPlaylist',
            size: 'lg',
            title: t('page.contextMenu.addToPlaylist'),
        });
    };

    const button = (
        label: string,
        icon: 'goToItem' | 'mediaPlayLast' | 'mediaPlayNext' | 'playlistAdd',
        run: () => void,
    ) => (
        <button
            aria-label={label}
            className={styles.songButton}
            onClick={(event) => {
                event.stopPropagation();
                run();
            }}
            title={label}
            type="button"
            {...quiet}
        >
            <Icon icon={icon} size={15} />
        </button>
    );

    return (
        <Command.Item
            className={styles.song}
            disabled={disabled}
            onSelect={() => {
                onPlay(Play.NOW);
                close();
            }}
            value={`song-${song.id}`}
        >
            <Cover
                className={styles.small}
                explicitStatus={song.explicitStatus}
                id={song.imageId}
                itemType={LibraryItem.SONG}
                src={song.imageUrl}
            />
            <span className={styles.songText}>
                <span className={styles.songName} title={song.name}>
                    {song.name}
                </span>
                <span className={styles.songSub}>
                    {song.artists.map((artist) => artist.name).join(', ')}
                </span>
            </span>
            <span className={styles.songButtons}>
                {button('Play next', 'mediaPlayNext', () => onPlay(Play.NEXT))}
                {button('Add to the queue', 'mediaPlayLast', () => onPlay(Play.LAST))}
                {button(t('action.addToPlaylist'), 'playlistAdd', addToPlaylist)}
                {button('Open the album', 'goToItem', onOpenAlbum)}
            </span>
            <span className={styles.songTime}>{formatDuration(song.duration)}</span>
        </Command.Item>
    );
};

// ---------- while the library answers: quiet shapes where the results will be ----------
const Skeleton = ({ scope }: { scope: Scope }) => (
    <div aria-hidden className={styles.skeleton}>
        {scope === 'all' && <div className={styles.skeletonBest} />}
        <div className={styles.skeletonRow} />
        <div className={styles.skeletonRow} />
        <div className={styles.skeletonRow} />
        <div className={styles.skeletonRow} />
    </div>
);
