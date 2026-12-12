import { openContextModal } from '@mantine/modals';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Command } from 'cmdk';
import formatDuration from 'format-duration';
import { nanoid } from 'nanoid/non-secure';
import { type RefObject, useEffect } from 'react';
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

interface SailResultsProps {
    act: (action: SailAction) => void;
    close: () => void;
    commands: SailAction[];
    listRef: RefObject<HTMLDivElement | null>;
    places: SailAction[];
    // what is typed right now (places, commands and playlists follow it at once)
    q: string;
    scope: Scope;
    select: (value: string) => void;
    // what the library was asked for (a moment behind the typing)
    term: string;
}

type Top =
    | { item: Album; kind: 'album' }
    | { item: AlbumArtist; kind: 'artist' }
    | { item: Playlist; kind: 'playlist' }
    | { item: Song; kind: 'song' };

// What shows once something is typed: the best match as a card, songs as rows, albums and artists as
// covers, playlists, then the places and commands with those words in them.
export const SailResults = ({
    act,
    close,
    commands,
    listRef,
    places,
    q,
    scope,
    select,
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
    const behind = term !== q || search.isPlaceholderData;
    const loading = library && !data && !search.isError && (term !== q || search.isPending);

    // fresh results: the first of them is the selected one, and the list starts at its top
    const settled = library ? !!data && !search.isPlaceholderData : true;
    useEffect(() => {
        if (!settled) return;
        const list = listRef.current;
        if (!list) return;
        list.scrollTop = 0;
        const first = list.querySelector('[cmdk-item]:not([data-disabled="true"])');
        if (first) select(first.getAttribute('data-value') ?? '');
    }, [data, listRef, scope, select, settled]);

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

    const nothing = search.isError
        ? 'The search did not work. Check the connection and try again.'
        : scope === 'all'
          ? `Nothing found for "${q}". Check the spelling or try fewer words.`
          : `No ${scope} found for "${q}".`;

    const covers = clsx(styles.strip, scope !== 'all' && styles.wrap);

    return (
        <div className={clsx(styles.results, behind && !!data && styles.behind)}>
            {loading && <Skeleton scope={scope} />}

            {top && (
                <Section title="Top result">
                    <TopCard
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
                <Section onSeeAll={seeAll(LibraryItem.SONG)} title="Songs">
                    <div className={styles.rows}>
                        {songs.map((song) => (
                            <SongRow
                                close={close}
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
                <Section onSeeAll={seeAll(LibraryItem.ALBUM)} title="Albums">
                    <div className={covers}>
                        {albums.map((album) => (
                            <Command.Item
                                className={styles.card}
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
                <Section onSeeAll={seeAll(LibraryItem.ALBUM_ARTIST)} title="Artists">
                    <div className={covers}>
                        {artists.map((artist) => (
                            <Command.Item
                                className={clsx(styles.card, styles.person)}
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

            {!loading && !found && <p className={styles.nothing}>{nothing}</p>}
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

const TopCard = ({ onOpen, onPlay, top }: { onOpen: () => void; onPlay: () => void; top: Top }) => {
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
    onOpenAlbum,
    onPlay,
    song,
}: {
    close: () => void;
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
