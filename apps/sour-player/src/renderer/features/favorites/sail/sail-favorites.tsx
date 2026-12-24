import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { generatePath, Link, useSearchParams } from 'react-router';

import styles from './sail-favorites.module.css';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import {
    FavoritesFrame,
    type FrameCover,
    matches,
    playLength,
    plural,
    type SortOption,
} from '/@/renderer/features/favorites/sail/favorites-frame';
import { RecordCard } from '/@/renderer/features/favorites/sail/record-card';
import { useHermesVideoStore } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import { FavoritesThemed } from '/@/renderer/features/sour/components/playlist-theme';
import { useShownCount } from '/@/renderer/features/sour/library/library-page';
import {
    heartVersion,
    isOldHermes,
    ORIGINAL,
    startWithVersion,
    useHeartedIds,
    useSongVersions,
    useVersions,
} from '/@/renderer/features/sour/versions/versions';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { toast } from '/@/shared/components/toast/toast';
import {
    AlbumArtistListSort,
    AlbumListSort,
    LibraryItem,
    type Song,
    type SongListResponse,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

const heartFailed = (e: Error) =>
    isOldHermes(e) ? toast.warn({ message: e.message }) : toast.error({ message: e.message });

// one shared collator: localeCompare with options builds one on every call
const favCollator = new Intl.Collator(undefined, { sensitivity: 'base' });

const byText =
    <T,>(get: (item: T) => null | string | undefined) =>
    (a: T, b: T) =>
        favCollator.compare(get(a) || '', get(b) || '');

const SONG_SORTS: SortOption[] = [
    { label: 'Recently hearted', value: 'hearted' },
    { label: 'Title', value: 'title' },
    { label: 'Artist', value: 'artist' },
    { label: 'Album', value: 'album' },
];

const sortSongs = (songs: Song[], sort: string) => {
    if (sort === 'title') return [...songs].sort(byText((s: Song) => s.name));
    if (sort === 'artist')
        return [...songs].sort(
            (a, b) => byText((s: Song) => s.artistName)(a, b) || byText((s: Song) => s.album)(a, b),
        );
    if (sort === 'album') return [...songs].sort(byText((s: Song) => s.album));
    return songs;
};

const coversOf = (items: FrameCover[]) =>
    items.map(({ id, imageId, imageUrl }) => ({ id, imageId, imageUrl }));

type Handlers = {
    onFavorite: (song: Song, on: boolean) => void;
    onPlay: (song: Song, version: string) => void;
    serverId: string;
};

// a card for one song: its hearted versions come from the versions list (re-read when it changes)
const SongCard = ({
    favorite,
    handlers,
    song,
}: {
    favorite: boolean;
    handlers: Handlers;
    song: Song;
}) => {
    const entry = useSongVersions(song);
    const heartedIds = useHeartedIds(entry);
    const versions = entry
        ? heartedIds
              .map((id) => entry.versions.find((v) => v.id === id))
              .filter((v): v is NonNullable<typeof v> => !!v)
        : [];
    // a song shown only for its hearted versions goes once the last of them is unhearted
    if (!favorite && !versions.length) return null;
    return (
        <RecordCard
            favorite={favorite}
            onHeart={(s, version, on) => {
                if (version === ORIGINAL) handlers.onFavorite(s, on);
                else if (entry) void heartVersion(entry, version, on, s.id).catch(heartFailed);
            }}
            onPlay={handlers.onPlay}
            serverId={handlers.serverId}
            song={song}
            versions={versions}
        />
    );
};

const Empty = ({ note, title }: { note: string; title: string }) => (
    <div className={styles.empty}>
        <span className={styles.emptyTitle}>{title}</span>
        <span>{note}</span>
    </div>
);

const Placeholders = () => (
    <div className={styles.grid}>
        {Array.from({ length: 8 }, (_, i) => (
            <div aria-hidden className={styles.placeholder} key={i} />
        ))}
    </div>
);

// ---- songs: every favourite as a big card, the hearted versions as records under the cover ----
const FavoriteSongs = () => {
    const serverId = useCurrentServer()?.id || '';
    const [sort, setSort] = useState('hearted');
    const [filter, setFilter] = useState('');
    const queryClient = useQueryClient();
    const player = usePlayer();
    const setFavorite = useSetFavorite();
    const favs = useVersions((s) => s.favs);
    const byKey = useVersions((s) => s.byKey);
    const listUrl = useVersions((s) => s.url);
    const hermesUrl = useHermesVideoStore((s) => s.url);

    const key = ['sail-favorites', serverId];
    const list = useQuery({
        enabled: !!serverId,
        queryFn: ({ signal }) =>
            api.controller.getSongList({
                apiClientProps: { serverId, signal },
                query: {
                    favorite: true,
                    sortBy: SongListSort.FAVORITED,
                    sortOrder: SortOrder.DESC,
                    startIndex: 0,
                },
            }),
        queryKey: key,
        staleTime: 30000,
    });
    const songs = list.data?.items ?? [];
    const favoriteIds = new Set(songs.map((s) => s.id));

    // versions hearted on songs that aren't favourites themselves (newest heart first)
    const leftoverIds: string[] = [];
    if (listUrl && listUrl === hermesUrl && list.isSuccess) {
        const newest = new Map<string, number>();
        for (const [entryKey, row] of Object.entries(favs)) {
            const entry = byKey[entryKey];
            if (!entry) continue;
            for (const f of row) {
                if (!f.song || favoriteIds.has(f.song)) continue;
                if (!entry.versions.some((v) => v.id === f.id)) continue;
                newest.set(f.song, Math.max(newest.get(f.song) ?? 0, f.at));
            }
        }
        leftoverIds.push(...[...newest.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id));
    }
    const leftovers = useQueries({
        queries: leftoverIds.map((id) => ({
            enabled: !!serverId,
            queryFn: ({ signal }: { signal: AbortSignal }) =>
                api.controller.getSongDetail({
                    apiClientProps: { serverId, signal },
                    query: { id },
                }),
            queryKey: queryKeys.songs.detail(serverId, { id }),
            retry: false,
            staleTime: 5 * 60000,
        })),
    })
        .map((q) => q.data)
        .filter((s): s is Song => !!s);

    // the list follows the filter a moment behind the typing, so the box stays quick
    const deferredFilter = useDeferredValue(filter);
    const shownSongs = sortSongs(
        songs.filter((s) => matches(deferredFilter, s.name, s.artistName, s.album)),
        sort,
    );
    const shownLeftovers = sortSongs(
        leftovers.filter((s) => matches(deferredFilter, s.name, s.artistName, s.album)),
        sort,
    );

    const play = (song: Song, version: string, queue: Song[]) => {
        startWithVersion(song.id, version);
        player.addToQueueByData(queue, Play.NOW, song.id, null, false, true);
    };
    const latest: Omit<Handlers, 'serverId'> = {
        onFavorite: (song, on) => {
            setFavorite(serverId, [song.id], LibraryItem.SONG, on);
            // the list here follows at once (the server is asked again next time)
            queryClient.setQueryData<SongListResponse>(key, (old) => {
                if (!old) return old;
                const items = on
                    ? [
                          { ...song, userFavorite: true },
                          ...old.items.filter((s) => s.id !== song.id),
                      ]
                    : old.items.filter((s) => s.id !== song.id);
                return { ...old, items, totalRecordCount: items.length };
            });
            if (!on) toast.info({ message: `${song.name} is out of your favorites` });
        },
        onPlay: (song, version) =>
            play(song, version, favoriteIds.has(song.id) ? shownSongs : [song]),
    };
    // the cards get handlers that stay the same, reading the newest list when used, so a filter
    // change doesn't re-render every card
    const latestRef = useRef(latest);
    useLayoutEffect(() => {
        latestRef.current = latest;
    });
    const handlers = useMemo<Handlers>(
        () => ({
            onFavorite: (song, on) => latestRef.current.onFavorite(song, on),
            onPlay: (song, version) => latestRef.current.onPlay(song, version),
            serverId,
        }),
        [serverId],
    );

    const artists = new Set(songs.map((s) => s.artistName).filter(Boolean)).size;
    const length = playLength(songs.reduce((sum, s) => sum + (s.duration || 0), 0));
    const stats = list.isLoading
        ? 'Loading your hearts...'
        : [
              plural(songs.length, 'song'),
              artists ? plural(artists, 'artist') : '',
              length,
              leftovers.length
                  ? `${plural(leftovers.length, 'more song')} with hearted versions`
                  : '',
          ]
              .filter(Boolean)
              .join(' · ');

    const anyRecords = Object.values(favs).some((row) => row.length > 0);
    const total = songs.length + leftovers.length;
    const shownTotal = shownSongs.length + shownLeftovers.length;
    // a first part of the cards, and more as the end comes near
    const { sentinel, shown } = useShownCount(shownTotal, `${sort}|${deferredFilter}`, 60);

    return (
        <FavoritesFrame
            actions={
                songs.length > 0 && (
                    <>
                        <button
                            className={clsx(tokens.pill, tokens.primary)}
                            onClick={() =>
                                player.addToQueueByData(
                                    shownSongs.length ? shownSongs : songs,
                                    Play.NOW,
                                    undefined,
                                    null,
                                    false,
                                    true,
                                )
                            }
                            type="button"
                        >
                            <Icon icon="mediaPlay" size="md" />
                            Play
                        </button>
                        <button
                            className={tokens.pill}
                            onClick={() =>
                                player.addToQueueByData(
                                    shownSongs.length ? shownSongs : songs,
                                    Play.SHUFFLE,
                                    undefined,
                                    null,
                                    false,
                                    true,
                                )
                            }
                            type="button"
                        >
                            <Icon icon="mediaShuffle" size="sm" />
                            Shuffle
                        </button>
                    </>
                )
            }
            covers={coversOf([...songs, ...leftovers])}
            filter={filter}
            itemType={LibraryItem.SONG}
            onFilter={setFilter}
            onSort={setSort}
            serverId={serverId}
            sort={sort}
            sortOptions={SONG_SORTS}
            stats={stats}
        >
            {list.isLoading ? (
                <Placeholders />
            ) : list.isError ? (
                <Empty
                    note="Check that your music server is on."
                    title="Couldn't load your favorites"
                />
            ) : total === 0 ? (
                <Empty
                    note="Heart a song anywhere in the app and it shows up here."
                    title="No favorite songs yet"
                />
            ) : shownTotal === 0 ? (
                <Empty note="Try other words, or clear the filter." title="Nothing matches" />
            ) : (
                <>
                    {anyRecords && (
                        <p className={styles.hint}>
                            Songs with hearted versions have a record under the cover. Rest the
                            pointer on one and turn the mouse wheel, or tap the record, to bring
                            that version on top.
                        </p>
                    )}
                    <div className={styles.grid}>
                        {shownSongs.slice(0, shown).map((song) => (
                            <SongCard favorite handlers={handlers} key={song.id} song={song} />
                        ))}
                        {shownLeftovers
                            .slice(0, Math.max(0, shown - shownSongs.length))
                            .map((song) => (
                                <SongCard
                                    favorite={false}
                                    handlers={handlers}
                                    key={`v-${song.id}`}
                                    song={song}
                                />
                            ))}
                    </div>
                    {sentinel}
                </>
            )}
        </FavoritesFrame>
    );
};

interface Tile {
    id: string;
    imageId: null | string;
    imageUrl: null | string;
    play: () => void;
    sub: string;
    title: string;
    to: string;
}

const TileGrid = ({
    itemType,
    round,
    serverId,
    tiles,
}: {
    itemType: LibraryItem;
    round?: boolean;
    serverId: string;
    tiles: Tile[];
}) => (
    <div className={styles.grid}>
        {tiles.map((tile) => (
            <div className={styles.coverCard} key={tile.id}>
                <div className={styles.art}>
                    <Link
                        aria-label={`Open ${tile.title}`}
                        className={clsx(styles.cover, round && styles.round)}
                        to={tile.to}
                    >
                        <ItemImage
                            className={styles.coverImage}
                            containerClassName={styles.coverImage}
                            id={tile.imageId}
                            itemType={itemType}
                            serverId={serverId}
                            src={tile.imageUrl}
                            type="itemCard"
                        />
                    </Link>
                    <button
                        aria-label={`Play ${tile.title}`}
                        className={styles.play}
                        onClick={tile.play}
                        title={`Play ${tile.title}`}
                        type="button"
                    >
                        <Icon icon="mediaPlay" size="lg" />
                    </button>
                </div>
                <div className={styles.text}>
                    <Link className={styles.coverTitle} title={tile.title} to={tile.to}>
                        {tile.title}
                    </Link>
                    <span className={styles.sub}>{tile.sub}</span>
                </div>
            </div>
        ))}
    </div>
);

const ALBUM_SORTS: SortOption[] = [
    { label: 'Recently hearted', value: 'hearted' },
    { label: 'Title', value: 'title' },
    { label: 'Artist', value: 'artist' },
];

const FavoriteAlbums = () => {
    const serverId = useCurrentServer()?.id || '';
    const player = usePlayer();
    const [sort, setSort] = useState('hearted');
    const [filter, setFilter] = useState('');
    const list = useQuery({
        ...albumQueries.list({
            query: {
                favorite: true,
                sortBy: AlbumListSort.FAVORITED,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: !!serverId,
        staleTime: 30000,
    });
    const albums = list.data?.items ?? [];
    const deferredFilter = useDeferredValue(filter);
    let shown = albums.filter((a) => matches(deferredFilter, a.name, a.albumArtistName));
    if (sort === 'title') shown = [...shown].sort(byText((a: (typeof albums)[number]) => a.name));
    if (sort === 'artist')
        shown = [...shown].sort(byText((a: (typeof albums)[number]) => a.albumArtistName));
    const artists = new Set(albums.map((a) => a.albumArtistName).filter(Boolean)).size;
    const ids = (shown.length ? shown : albums).map((a) => a.id);
    const playAll = (how: Play) => player.addToQueueByFetch(serverId, ids, LibraryItem.ALBUM, how);
    const more = useShownCount(shown.length, `${sort}|${deferredFilter}`, 60);

    return (
        <FavoritesFrame
            actions={albums.length > 0 && <PlayPills onPlay={playAll} />}
            covers={coversOf(albums)}
            filter={filter}
            itemType={LibraryItem.ALBUM}
            onFilter={setFilter}
            onSort={setSort}
            serverId={serverId}
            sort={sort}
            sortOptions={ALBUM_SORTS}
            stats={
                list.isLoading
                    ? 'Loading your hearts...'
                    : [plural(albums.length, 'album'), artists ? plural(artists, 'artist') : '']
                          .filter(Boolean)
                          .join(' · ')
            }
        >
            {list.isLoading ? (
                <Placeholders />
            ) : !albums.length ? (
                <Empty
                    note="Heart an album and it shows up here."
                    title={
                        list.isError
                            ? "Couldn't load your favorite albums"
                            : 'No favorite albums yet'
                    }
                />
            ) : !shown.length ? (
                <Empty note="Try other words, or clear the filter." title="Nothing matches" />
            ) : (
                <>
                    <TileGrid
                        itemType={LibraryItem.ALBUM}
                        serverId={serverId}
                        tiles={shown.slice(0, more.shown).map((album) => ({
                            id: album.id,
                            imageId: album.imageId,
                            imageUrl: album.imageUrl,
                            play: () =>
                                player.addToQueueByFetch(
                                    serverId,
                                    [album.id],
                                    LibraryItem.ALBUM,
                                    Play.NOW,
                                ),
                            sub: album.albumArtistName,
                            title: album.name,
                            to: generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: album.id }),
                        }))}
                    />
                    {more.sentinel}
                </>
            )}
        </FavoritesFrame>
    );
};

const ARTIST_SORTS: SortOption[] = [
    { label: 'Name', value: 'name' },
    { label: 'Most albums', value: 'albums' },
];

const FavoriteArtists = () => {
    const serverId = useCurrentServer()?.id || '';
    const player = usePlayer();
    const [sort, setSort] = useState('name');
    const [filter, setFilter] = useState('');
    const list = useQuery({
        ...artistsQueries.albumArtistList({
            query: {
                favorite: true,
                sortBy: AlbumArtistListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: !!serverId,
        staleTime: 30000,
    });
    const artists = list.data?.items ?? [];
    const deferredFilter = useDeferredValue(filter);
    let shown = artists.filter((a) => matches(deferredFilter, a.name));
    if (sort === 'albums')
        shown = [...shown].sort((a, b) => (b.albumCount ?? 0) - (a.albumCount ?? 0));
    const ids = (shown.length ? shown : artists).map((a) => a.id);
    const playAll = (how: Play) =>
        player.addToQueueByFetch(serverId, ids, LibraryItem.ALBUM_ARTIST, how);
    const more = useShownCount(shown.length, `${sort}|${deferredFilter}`, 60);

    return (
        <FavoritesFrame
            actions={artists.length > 0 && <PlayPills onPlay={playAll} />}
            covers={coversOf(artists)}
            filter={filter}
            itemType={LibraryItem.ALBUM_ARTIST}
            onFilter={setFilter}
            onSort={setSort}
            serverId={serverId}
            sort={sort}
            sortOptions={ARTIST_SORTS}
            stats={list.isLoading ? 'Loading your hearts...' : plural(artists.length, 'artist')}
        >
            {list.isLoading ? (
                <Placeholders />
            ) : !artists.length ? (
                <Empty
                    note="Heart an artist and they show up here."
                    title={
                        list.isError
                            ? "Couldn't load your favorite artists"
                            : 'No favorite artists yet'
                    }
                />
            ) : !shown.length ? (
                <Empty note="Try other words, or clear the filter." title="Nothing matches" />
            ) : (
                <>
                    <TileGrid
                        itemType={LibraryItem.ALBUM_ARTIST}
                        round
                        serverId={serverId}
                        tiles={shown.slice(0, more.shown).map((artist) => ({
                            id: artist.id,
                            imageId: artist.imageId,
                            imageUrl: artist.imageUrl,
                            play: () =>
                                player.addToQueueByFetch(
                                    serverId,
                                    [artist.id],
                                    LibraryItem.ALBUM_ARTIST,
                                    Play.NOW,
                                ),
                            sub: artist.albumCount ? plural(artist.albumCount, 'album') : 'Artist',
                            title: artist.name,
                            to: generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                                albumArtistId: artist.id,
                            }),
                        }))}
                    />
                    {more.sentinel}
                </>
            )}
        </FavoritesFrame>
    );
};

const PlayPills = ({ onPlay }: { onPlay: (how: Play) => void }) => (
    <>
        <button
            className={clsx(tokens.pill, tokens.primary)}
            onClick={() => onPlay(Play.NOW)}
            type="button"
        >
            <Icon icon="mediaPlay" size="md" />
            Play
        </button>
        <button className={tokens.pill} onClick={() => onPlay(Play.SHUFFLE)} type="button">
            <Icon icon="mediaShuffle" size="sm" />
            Shuffle
        </button>
    </>
);

// (0.17) Favorites in the Sail look: a big top with your newest hearts, then your favourite songs as big cards
// (hearted versions as records under the cover), or the albums and artists you hearted. The older looks keep
// the old page.
export const SailFavorites = () => {
    const [params] = useSearchParams();
    const type = (params.get('type') as LibraryItem) || LibraryItem.SONG;
    return (
        <AnimatedPage>
            <FavoritesThemed>
                <NativeScrollArea>
                    <div className={clsx(tokens.tokens, tokens.page)}>
                        <section className={styles.section}>
                            {type === LibraryItem.ALBUM ? (
                                <FavoriteAlbums key="albums" />
                            ) : type === LibraryItem.ALBUM_ARTIST ? (
                                <FavoriteArtists key="artists" />
                            ) : (
                                <FavoriteSongs key="songs" />
                            )}
                        </section>
                    </div>
                </NativeScrollArea>
            </FavoritesThemed>
        </AnimatedPage>
    );
};
