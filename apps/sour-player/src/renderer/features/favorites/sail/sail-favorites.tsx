import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { generatePath, Link, useNavigate, useSearchParams } from 'react-router';

import styles from './sail-favorites.module.css';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { RecordCard } from '/@/renderer/features/favorites/sail/record-card';
import { useHermesVideoStore } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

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

    const play = (song: Song, version: string, queue: Song[]) => {
        startWithVersion(song.id, version);
        player.addToQueueByData(queue, Play.NOW, song.id, null, false, true);
    };
    const handlers: Handlers = {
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
        onPlay: (song, version) => play(song, version, favoriteIds.has(song.id) ? songs : [song]),
        serverId,
    };

    if (list.isLoading) return <Placeholders />;
    if (list.isError)
        return (
            <Empty
                note="Check that your music server is on."
                title="Couldn't load your favorites"
            />
        );

    const anyRecords = Object.values(favs).some((row) => row.length > 0);
    return (
        <>
            <div className={styles.head}>
                <span className={styles.pageNote}>
                    {plural(songs.length, 'song')}
                    {leftovers.length
                        ? ` · ${plural(leftovers.length, 'more song')} with hearted versions`
                        : ''}
                </span>
                {songs.length > 0 && (
                    <div className={styles.actions}>
                        <button
                            className={clsx(tokens.pill, tokens.primary)}
                            onClick={() =>
                                player.addToQueueByData(
                                    songs,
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
                                    songs,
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
                    </div>
                )}
            </div>
            {anyRecords && songs.length + leftovers.length > 0 && (
                <p className={styles.hint}>
                    Songs with hearted versions have a record under the cover. Rest the pointer on
                    one and turn the mouse wheel, or tap the record, to bring that version on top.
                </p>
            )}
            {songs.length + leftovers.length === 0 ? (
                <Empty
                    note="Heart a song anywhere in the app and it shows up here."
                    title="No favorite songs yet"
                />
            ) : (
                <div className={styles.grid}>
                    {songs.map((song) => (
                        <SongCard favorite handlers={handlers} key={song.id} song={song} />
                    ))}
                    {leftovers.map((song) => (
                        <SongCard
                            favorite={false}
                            handlers={handlers}
                            key={`v-${song.id}`}
                            song={song}
                        />
                    ))}
                </div>
            )}
        </>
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

const FavoriteAlbums = () => {
    const serverId = useCurrentServer()?.id || '';
    const player = usePlayer();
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
    if (list.isLoading) return <Placeholders />;
    const albums = list.data?.items ?? [];
    if (!albums.length)
        return (
            <Empty
                note="Heart an album and it shows up here."
                title={
                    list.isError ? "Couldn't load your favorite albums" : 'No favorite albums yet'
                }
            />
        );
    return (
        <>
            <span className={styles.pageNote}>{plural(albums.length, 'album')}</span>
            <TileGrid
                itemType={LibraryItem.ALBUM}
                serverId={serverId}
                tiles={albums.map((album) => ({
                    id: album.id,
                    imageId: album.imageId,
                    imageUrl: album.imageUrl,
                    play: () =>
                        player.addToQueueByFetch(serverId, [album.id], LibraryItem.ALBUM, Play.NOW),
                    sub: album.albumArtistName,
                    title: album.name,
                    to: generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: album.id }),
                }))}
            />
        </>
    );
};

const FavoriteArtists = () => {
    const serverId = useCurrentServer()?.id || '';
    const player = usePlayer();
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
    if (list.isLoading) return <Placeholders />;
    const artists = list.data?.items ?? [];
    if (!artists.length)
        return (
            <Empty
                note="Heart an artist and they show up here."
                title={
                    list.isError ? "Couldn't load your favorite artists" : 'No favorite artists yet'
                }
            />
        );
    return (
        <>
            <span className={styles.pageNote}>{plural(artists.length, 'artist')}</span>
            <TileGrid
                itemType={LibraryItem.ALBUM_ARTIST}
                round
                serverId={serverId}
                tiles={artists.map((artist) => ({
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
        </>
    );
};

const TABS: { label: string; type: LibraryItem }[] = [
    { label: 'Songs', type: LibraryItem.SONG },
    { label: 'Albums', type: LibraryItem.ALBUM },
    { label: 'Artists', type: LibraryItem.ALBUM_ARTIST },
];

// (0.17) Favorites in the Sail look: your favourite songs as big cards (hearted versions as records under the
// cover), and the albums and artists you hearted. The older looks keep the old page.
export const SailFavorites = () => {
    const [params] = useSearchParams();
    const navigate = useNavigate();
    const type = (params.get('type') as LibraryItem) || LibraryItem.SONG;
    return (
        <AnimatedPage>
            <NativeScrollArea>
                <div className={clsx(tokens.tokens, tokens.page)}>
                    <div className={styles.head}>
                        <div className={styles.heading}>
                            <h1 className={styles.pageTitle}>Favorites</h1>
                        </div>
                        <div aria-label="Show" className={styles.tabs} role="tablist">
                            {TABS.map((tab) => (
                                <button
                                    aria-selected={type === tab.type}
                                    className={clsx(styles.tab, type === tab.type && styles.tabOn)}
                                    key={tab.type}
                                    onClick={() => navigate(`?type=${tab.type}`, { replace: true })}
                                    role="tab"
                                    type="button"
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                    </div>
                    <section className={styles.section}>
                        {type === LibraryItem.ALBUM ? (
                            <FavoriteAlbums />
                        ) : type === LibraryItem.ALBUM_ARTIST ? (
                            <FavoriteArtists />
                        ) : (
                            <FavoriteSongs />
                        )}
                    </section>
                </div>
            </NativeScrollArea>
        </AnimatedPage>
    );
};
