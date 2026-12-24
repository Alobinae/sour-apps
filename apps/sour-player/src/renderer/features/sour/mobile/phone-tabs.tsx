import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { MouseEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { generatePath, useNavigate, useSearchParams } from 'react-router';

import styles from './phone-tabs.module.css';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { openCreatePlaylistModal } from '/@/renderer/features/playlists/components/create-playlist-form';
import { useIsSailPhone } from '/@/renderer/features/shared/sail/use-sail-desktop';
import { PeoplePanel } from '/@/renderer/features/sour/components/people';
import { isNativeApp, onSourMedia, sourMedia } from '/@/renderer/features/sour/mobile/android';
import { isIphone } from '/@/renderer/features/sour/mobile/ios-look';
import {
    clearOffline,
    offlineAvailable,
    offlineBytes,
    offlineReasons,
    onOfflineProgress,
    setAlbumOffline,
    setFavoritesOffline,
    setPlaylistOffline,
    setSongOffline,
    syncOffline,
} from '/@/renderer/features/sour/mobile/offline';
import { usePhoneSettings, usePhoneStore } from '/@/renderer/features/sour/mobile/phone-store';
import { useIsAdmin } from '/@/renderer/features/sour/updates/test-log';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer } from '/@/renderer/store';
import { usePlayerStoreBase, usePlayerVolume } from '/@/renderer/store/player.store';
import { Icon } from '/@/shared/components/icon/icon';
import { Switch } from '/@/shared/components/switch/switch';
import { toast } from '/@/shared/components/toast/toast';
import {
    AlbumArtistListSort,
    AlbumListSort,
    LibraryItem,
    PlaylistListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';

// The phone app's tabs in the 0.11 look (after Substreamer's layout): Home, Library, Offline, Friends, You.
// (0.17) In the Sail look (Sail on a phone) the same pages wear Sail: its title, pills, surfaces and cover cards.

const mb = (bytes: number) =>
    bytes >= 1024 ** 3
        ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
        : `${Math.round(bytes / 1024 ** 2)} MB`;

const TabPage = ({
    children,
    right,
    title,
}: {
    children: ReactNode;
    right?: ReactNode;
    title: string;
}) => {
    const sail = useIsSailPhone();
    return (
        <div className={clsx(styles.page, sail && [tokens.tokens, styles.sail])}>
            <header className={styles.header}>
                <h1>{title}</h1>
                {right}
            </header>
            {children}
        </div>
    );
};

// ---------- the search bar at the top of Home and Library (opens Search) ----------
export const PhoneSearchBar = ({
    placeholder = 'Search songs, albums, artists',
}: {
    placeholder?: string;
}) => {
    const navigate = useNavigate();
    return (
        <button
            className={styles.searchBar}
            onClick={() => navigate(AppRoute.PHONE_SEARCH)}
            type="button"
        >
            <Icon className={styles.icon} icon="search" size="md" />
            <span>{placeholder}</span>
        </button>
    );
};

// ---------- volume: the phone's own media volume in the app (the side buttons move it too) ----------
export const PhoneVolume = () => {
    const native = isNativeApp();
    const player = usePlayer();
    const appVolume = usePlayerVolume();
    const [phone, setPhone] = useState<null | number>(null);
    // when the slider was last moved here (the phone's answer a moment later mustn't pull it back)
    const moved = useRef(0);
    // the phone has answered (or can't): only then is "no volume here" known
    const [asked, setAsked] = useState(!native);
    useEffect(() => {
        if (!native) return undefined;
        // (0.16) asked again every second or so while the slider shows, and when the app comes back to the
        // front: on iPhone the side buttons' news didn't always arrive, so the slider sat where it was
        const read = () =>
            sourMedia('volume')
                .then((r: { value?: number }) => {
                    if (Date.now() - moved.current > 900) setPhone(Number(r?.value ?? 1));
                })
                .catch(() => setPhone(null))
                .finally(() => setAsked(true));
        read();
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'visible') read();
        }, 1200);
        document.addEventListener('visibilitychange', read);
        const off = onSourMedia('volume', (d: { value?: number }) =>
            setPhone(Number(d?.value ?? 0)),
        );
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', read);
            off();
        };
    }, [native]);
    const value = native && phone != null ? Math.round(phone * 100) : appVolume;
    const change = (v: number) => {
        if (native && phone != null) {
            setPhone(v / 100);
            moved.current = Date.now();
            sourMedia('setVolume', { value: v / 100 }).catch(() => {});
        } else player.setVolume(v);
    };
    // (0.16) an iPhone without the app's volume (the Home Screen web app, or an old copy of the app): iOS
    // gives a page no way to set or read the volume, so a slider there did nothing
    if (isIphone() && asked && phone == null) {
        return (
            <div className={styles.volume}>
                <Icon icon="volumeNormal" size="md" />
                <small>Volume: the buttons on the side of your iPhone</small>
            </div>
        );
    }
    return (
        <div className={styles.volume}>
            <button
                aria-label="Quieter"
                onClick={() => change(Math.max(0, value - 10))}
                type="button"
            >
                <Icon icon={value === 0 ? 'volumeMute' : 'volumeNormal'} size="md" />
            </button>
            <input
                aria-label="Volume"
                max={100}
                min={0}
                onChange={(e) => change(Number(e.currentTarget.value))}
                style={{ '--level': `${value}%` } as React.CSSProperties}
                type="range"
                value={value}
            />
            <button
                aria-label="Louder"
                onClick={() => change(Math.min(100, value + 10))}
                type="button"
            >
                <Icon icon="volumeMax" size="md" />
            </button>
        </div>
    );
};

// ---------- Offline: its own tab (it used to be a window under Library) ----------
export const PhoneOffline = () => {
    const server = useCurrentServer();
    const settings = usePhoneSettings();
    const offline = usePhoneStore((s) => s.offline);
    const offlinePlaylists = usePhoneStore((s) => s.offlinePlaylists);
    const offlineAlbums = usePhoneStore((s) => s.offlineAlbums);
    const player = usePlayer();
    const [status, setStatus] = useState('');
    const [online, setOnline] = useState(() => navigator.onLine);
    useEffect(() => onOfflineProgress(setStatus), []);
    useEffect(() => {
        const on = () => setOnline(true);
        const off = () => setOnline(false);
        window.addEventListener('online', on);
        window.addEventListener('offline', off);
        return () => {
            window.removeEventListener('online', on);
            window.removeEventListener('offline', off);
        };
    }, []);
    const playlists =
        useQuery(
            playlistsQueries.list({
                options: { enabled: !!server?.id && online },
                query: { sortBy: PlaylistListSort.NAME, sortOrder: SortOrder.ASC, startIndex: 0 },
                serverId: server?.id,
            }),
        ).data?.items ?? [];
    const saved = Object.values(offline).map((o) => o.song);
    // the albums on the phone: downloaded whole, or with a few of their songs saved
    const byAlbum = new Map<
        string,
        {
            artist: string;
            id: string;
            imageId: null | string;
            name: string;
            songs: typeof saved;
            whole: boolean;
        }
    >();
    for (const song of saved) {
        if (!song.albumId) continue;
        const a = byAlbum.get(song.albumId) ?? {
            artist: song.albumArtistName || song.artistName,
            id: song.albumId,
            imageId: song.imageId,
            name: song.album || 'Album',
            songs: [],
            whole: !!offlineAlbums[song.albumId],
        };
        a.songs.push(song);
        byAlbum.set(song.albumId, a);
    }
    const albums = [...byAlbum.values()]
        .filter((a) => a.whole || a.songs.length >= 3)
        .sort((x, y) => x.name.localeCompare(y.name));
    for (const a of albums)
        a.songs.sort((x, y) => x.discNumber - y.discNumber || x.trackNumber - y.trackNumber);
    const used = offlineBytes();
    const limit = settings.offlineLimitMb * 1024 * 1024;
    const play = (shuffle: boolean, from?: string) => {
        const songs = shuffle ? [...saved].sort(() => Math.random() - 0.5) : saved;
        player.addToQueueByData(songs, Play.NOW, from);
    };
    if (!offlineAvailable()) {
        return (
            <TabPage title="Downloads">
                <p className={styles.note}>
                    Saving songs for offline needs the Sour Player app (or the web app added to the
                    Home Screen).
                </p>
            </TabPage>
        );
    }
    return (
        <TabPage title="Downloads">
            <div className={styles.storage}>
                <div className={styles.storageBar}>
                    <span
                        style={{ width: `${Math.min(100, (used / Math.max(1, limit)) * 100)}%` }}
                    />
                </div>
                <small>
                    {saved.length} songs · {mb(used)} of {mb(limit)}
                    {online ? '' : ' · no internet: only these play'}
                    {status ? ` · ${status}` : ''}
                </small>
            </div>
            {saved.length > 0 && (
                <div className={styles.actions}>
                    <button className={styles.primary} onClick={() => play(false)} type="button">
                        <Icon icon="mediaPlay" size="md" /> Play all
                    </button>
                    <button className={styles.secondary} onClick={() => play(true)} type="button">
                        <Icon icon="mediaShuffle" size="md" /> Shuffle
                    </button>
                </div>
            )}
            <section className={styles.section}>
                <h2>Favourites</h2>
                <div className={styles.cardList}>
                    <Switch
                        checked={settings.offlineFavorites}
                        description="Songs you heart download by themselves, and leave again when you un-heart them"
                        disabled={!online && !settings.offlineFavorites}
                        label="Download my favourites"
                        onChange={(e) => void setFavoritesOffline(e.currentTarget.checked)}
                    />
                </div>
            </section>
            {albums.length > 0 && (
                <section className={styles.section}>
                    <h2>Albums on this phone</h2>
                    <div className={styles.albumGrid}>
                        {albums.map((a) => (
                            <div className={styles.albumCard} key={a.id}>
                                <button
                                    className={styles.albumPlay}
                                    onClick={() => player.addToQueueByData(a.songs, Play.NOW)}
                                    type="button"
                                >
                                    <ItemImage
                                        className={styles.albumImage}
                                        containerClassName={styles.albumImage}
                                        id={a.imageId}
                                        itemType={LibraryItem.SONG}
                                        type="itemCard"
                                    />
                                    <span className={styles.rowText}>
                                        {a.name}
                                        <small>
                                            {a.artist} · {a.songs.length}{' '}
                                            {a.songs.length === 1 ? 'song' : 'songs'}
                                        </small>
                                    </span>
                                </button>
                                {a.whole && (
                                    <button
                                        aria-label={`Remove ${a.name} from this phone`}
                                        className={styles.albumRemove}
                                        onClick={() =>
                                            void setAlbumOffline(a.id, server!.id, false)
                                        }
                                        type="button"
                                    >
                                        <Icon icon="x" size="sm" />
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                </section>
            )}
            <section className={styles.section}>
                <h2>Playlists on this phone</h2>
                {!online && <p className={styles.note}>Connect to the internet to change these.</p>}
                <div className={styles.cardList}>
                    {playlists.map((p) => (
                        <Switch
                            checked={!!offlinePlaylists[p.id]}
                            disabled={!online}
                            key={p.id}
                            label={`${p.name} (${p.songCount ?? 0})`}
                            onChange={(e) =>
                                setPlaylistOffline(p.id, server!.id, e.currentTarget.checked)
                            }
                        />
                    ))}
                </div>
            </section>
            <section className={styles.section}>
                <h2>Songs</h2>
                {saved.length === 0 ? (
                    <p className={styles.note}>
                        Nothing here yet. Tap ⋯ on a song, album or playlist and pick Download,
                        switch on a playlist above, or let your favourites download by themselves.
                    </p>
                ) : (
                    <div className={styles.list}>
                        {saved.slice(0, 400).map((song) => {
                            const why = offlineReasons(offline[song.id]?.playlists ?? []);
                            return (
                                <div className={styles.songLine} key={song.id}>
                                    <button
                                        className={styles.songRow}
                                        data-song-id={song.id}
                                        onClick={() => play(false, song.id)}
                                        type="button"
                                    >
                                        <ItemImage
                                            className={styles.rowImage}
                                            containerClassName={styles.rowImage}
                                            id={song.imageId}
                                            itemType={LibraryItem.SONG}
                                            type="table"
                                        />
                                        <span className={styles.rowText}>
                                            {song.name}
                                            <small>
                                                {song.artistName}
                                                {why.favorite ? ' · favourite' : ''}
                                            </small>
                                        </span>
                                    </button>
                                    {why.song && (
                                        <button
                                            aria-label={`Remove ${song.name} from this phone`}
                                            className={styles.albumRemove}
                                            onClick={() => void setSongOffline(song, false)}
                                            type="button"
                                        >
                                            <Icon icon="x" size="sm" />
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>
            <section className={styles.section}>
                <h2>Settings</h2>
                <div className={styles.cardList}>
                    <Switch
                        checked={settings.offlineWifiOnly}
                        label="Only download on Wi-Fi"
                        onChange={(e) =>
                            usePhoneStore
                                .getState()
                                .set({ offlineWifiOnly: e.currentTarget.checked })
                        }
                    />
                    <label className={styles.limit}>
                        Space for saved songs
                        <select
                            onChange={(e) =>
                                usePhoneStore
                                    .getState()
                                    .set({ offlineLimitMb: Number(e.currentTarget.value) })
                            }
                            value={settings.offlineLimitMb}
                        >
                            {[
                                ...new Set([
                                    1000,
                                    2000,
                                    4000,
                                    8000,
                                    16000,
                                    32000,
                                    64000,
                                    settings.offlineLimitMb,
                                ]),
                            ]
                                .sort((x, y) => x - y)
                                .map((n) => (
                                    <option key={n} value={n}>
                                        {mb(n * 1024 * 1024)}
                                    </option>
                                ))}
                        </select>
                    </label>
                </div>
                <div className={styles.actions}>
                    <button
                        className={styles.secondary}
                        disabled={!online}
                        onClick={() => syncOffline()}
                        type="button"
                    >
                        Download now
                    </button>
                    <button
                        className={styles.danger}
                        onClick={() =>
                            clearOffline().then(() =>
                                toast.success({ message: 'Offline songs removed' }),
                            )
                        }
                        type="button"
                    >
                        Remove all
                    </button>
                </div>
            </section>
        </TabPage>
    );
};

// ---------- Library: albums, artists and playlists right in the tab (grid or list), the rest as chips ----------
const MORE: { icon: Parameters<typeof Icon>[0]['icon']; label: string; to: string }[] = [
    { icon: 'download', label: 'Downloads', to: AppRoute.PHONE_OFFLINE },
    { icon: 'itemSong', label: 'Songs', to: AppRoute.LIBRARY_SONGS },
    { icon: 'audioLines', label: 'Instrumentals', to: AppRoute.LIBRARY_INSTRUMENTALS },
    { icon: 'disc', label: 'Versions', to: AppRoute.LIBRARY_VERSIONS },
    { icon: 'radio', label: 'Radio', to: AppRoute.RADIO },
    { icon: 'podcast', label: 'Podcasts', to: AppRoute.SOUR_PODCASTS },
    { icon: 'grid', label: 'Tools', to: AppRoute.SOUR_LIBRARY },
];
type Kind = 'albums' | 'artists' | 'playlists';
const PAGE = 60;
const KIND_KEY = 'sour-phone-library-kind';
const GRID_KEY = 'sour-phone-library-grid';
const saved = (k: string, fallback: string) => {
    try {
        return localStorage.getItem(k) || fallback;
    } catch {
        return fallback;
    }
};
const keep = (k: string, v: string) => {
    try {
        localStorage.setItem(k, v);
    } catch {
        /* private mode: not remembered */
    }
};

// (data: the item itself, for its menu)
type Item = {
    data?: unknown;
    id: string;
    imageId?: null | string;
    name: string;
    sub: string;
    to: string;
};

const useLibraryItems = (kind: Kind, serverId?: string) =>
    useInfiniteQuery({
        enabled: !!serverId,
        getNextPageParam: (last: { items: Item[]; next: number }) =>
            last.items.length < PAGE ? undefined : last.next,
        initialPageParam: 0,
        queryFn: async ({ pageParam, signal }): Promise<{ items: Item[]; next: number }> => {
            const apiClientProps = { serverId: serverId!, signal };
            const query = { limit: PAGE, sortOrder: SortOrder.ASC, startIndex: pageParam };
            let items: Item[] = [];
            if (kind === 'albums') {
                const r: any = await api.controller.getAlbumList({
                    apiClientProps,
                    query: { ...query, sortBy: AlbumListSort.NAME },
                } as any);
                items = (r?.items ?? []).map((a: any) => ({
                    data: a,
                    id: a.id,
                    imageId: a.imageId,
                    name: a.name,
                    sub: [a.albumArtistName, a.releaseYear].filter(Boolean).join(' · '),
                    to: generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: a.id }),
                }));
            } else if (kind === 'artists') {
                const r: any = await api.controller.getAlbumArtistList({
                    apiClientProps,
                    query: { ...query, sortBy: AlbumArtistListSort.NAME },
                } as any);
                items = (r?.items ?? []).map((a: any) => ({
                    data: a,
                    id: a.id,
                    imageId: a.imageId,
                    name: a.name,
                    sub:
                        a.albumCount != null
                            ? `${a.albumCount} album${a.albumCount === 1 ? '' : 's'}`
                            : '',
                    to: generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                        albumArtistId: a.id,
                    }),
                }));
            } else {
                const r: any = await api.controller.getPlaylistList({
                    apiClientProps,
                    query: { ...query, sortBy: PlaylistListSort.NAME },
                } as any);
                items = (r?.items ?? []).map((p: any) => ({
                    data: p,
                    id: p.id,
                    imageId: p.imageId,
                    name: p.name,
                    sub: `${p.songCount ?? 0} songs${p.owner ? ` · ${p.owner}` : ''}`,
                    to: generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, { playlistId: p.id }),
                }));
            }
            return { items, next: pageParam + PAGE };
        },
        // (playlists sit with the other playlist lists, so making, renaming or deleting one refreshes them)
        queryKey:
            kind === 'playlists'
                ? [...queryKeys.playlists.root(serverId || ''), 'sour-phone-library']
                : ['sour-phone-library', serverId, kind],
        staleTime: kind === 'playlists' ? 0 : 5 * 60 * 1000,
    });

// (0.17) Sail: cover cards (round for artists) with their play button always there, or rows with a "…"; a
// long-press opens the same menu a right-click does
const SailLibraryItems = ({
    grid,
    items,
    itemType,
}: {
    grid: boolean;
    items: Item[];
    itemType: LibraryItem.ALBUM | LibraryItem.ALBUM_ARTIST | LibraryItem.PLAYLIST;
}) => {
    const navigate = useNavigate();
    const player = usePlayer();
    const server = useCurrentServer();
    const round = itemType === LibraryItem.ALBUM_ARTIST;
    const menu = (e: MouseEvent<HTMLElement>, it: Item) => {
        e.preventDefault();
        e.stopPropagation();
        if (!it.data) return;
        ContextMenuController.call({ cmd: { items: [it.data as any], type: itemType }, event: e });
    };
    const play = (it: Item) => {
        if (server?.id) player.addToQueueByFetch(server.id, [it.id], itemType, Play.NOW);
    };
    if (grid) {
        return (
            <div className={styles.sailGrid}>
                {items.map((it) => (
                    <div className={styles.sailCard} key={it.id} onContextMenu={(e) => menu(e, it)}>
                        <div className={clsx(styles.sailArt, round && styles.sailArtRound)}>
                            <button
                                aria-label={it.name}
                                className={styles.sailCover}
                                onClick={() => navigate(it.to)}
                                type="button"
                            >
                                <ItemImage
                                    className={styles.sailImage}
                                    containerClassName={styles.sailImage}
                                    id={it.imageId}
                                    itemType={itemType}
                                    type="itemCard"
                                />
                            </button>
                            <button
                                aria-label={`Play ${it.name}`}
                                className={styles.sailPlay}
                                onClick={() => play(it)}
                                onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                }}
                                type="button"
                            >
                                <Icon icon="mediaPlay" size="md" />
                            </button>
                        </div>
                        <button
                            className={clsx(styles.sailCardText, round && styles.sailCenter)}
                            onClick={() => navigate(it.to)}
                            tabIndex={-1}
                            type="button"
                        >
                            <span className={styles.sailCardTitle}>{it.name}</span>
                            {it.sub && <span className={styles.sailCardSub}>{it.sub}</span>}
                        </button>
                    </div>
                ))}
            </div>
        );
    }
    return (
        <div className={styles.sailRows}>
            {items.map((it) => (
                <div className={styles.sailRow} key={it.id} onContextMenu={(e) => menu(e, it)}>
                    <button
                        className={styles.sailRowMain}
                        onClick={() => navigate(it.to)}
                        type="button"
                    >
                        <ItemImage
                            className={clsx(styles.sailRowImage, round && styles.sailArtRound)}
                            containerClassName={clsx(
                                styles.sailRowImage,
                                round && styles.sailArtRound,
                            )}
                            id={it.imageId}
                            itemType={itemType}
                            type="table"
                        />
                        <span className={styles.sailRowText}>
                            <span className={styles.sailCardTitle}>{it.name}</span>
                            {it.sub && <span className={styles.sailCardSub}>{it.sub}</span>}
                        </span>
                    </button>
                    <button
                        aria-label={`More for ${it.name}`}
                        className={styles.sailRowMore}
                        onClick={(e) => menu(e, it)}
                        type="button"
                    >
                        <Icon icon="ellipsisHorizontal" size="md" />
                    </button>
                </div>
            ))}
        </div>
    );
};

export const PhoneLibraryTab = () => {
    const navigate = useNavigate();
    const server = useCurrentServer();
    // (0.17.4) admins: Sort versions, after Versions
    const sorterHermes = !!useHermesUrl();
    const sorter = useIsAdmin() && sorterHermes;
    const chips = sorter
        ? [
              ...MORE.slice(0, 4),
              { icon: 'sort' as const, label: 'Sort versions', to: AppRoute.LIBRARY_SORT_VERSIONS },
              ...MORE.slice(4),
          ]
        : MORE;
    // (0.16) Home's Library tiles open this page on Albums, Artists or Playlists
    const [params] = useSearchParams();
    const asked = params.get('kind') as Kind | null;
    const [kind, setKind] = useState<Kind>(() =>
        asked && ['albums', 'artists', 'playlists'].includes(asked)
            ? asked
            : (saved(KIND_KEY, 'albums') as Kind),
    );
    const [grid, setGrid] = useState(() => saved(GRID_KEY, 'grid') === 'grid');
    const sail = useIsSailPhone();
    const list = useLibraryItems(kind, server?.id);
    const items = list.data?.pages.flatMap((p) => p.items) ?? [];
    const [more, setMore] = useState<HTMLDivElement | null>(null);
    useEffect(() => {
        if (!more) return undefined;
        const watch = new IntersectionObserver(
            (entries) => {
                if (entries[0]?.isIntersecting && list.hasNextPage && !list.isFetchingNextPage)
                    list.fetchNextPage();
            },
            { rootMargin: '600px' },
        );
        watch.observe(more);
        return () => watch.disconnect();
    }, [list, more]);
    const itemType =
        kind === 'albums'
            ? LibraryItem.ALBUM
            : kind === 'artists'
              ? LibraryItem.ALBUM_ARTIST
              : LibraryItem.PLAYLIST;
    return (
        <TabPage
            right={
                <button
                    aria-label={grid ? 'Show as a list' : 'Show as a grid'}
                    className={styles.iconButton}
                    onClick={() => {
                        setGrid(!grid);
                        keep(GRID_KEY, grid ? 'list' : 'grid');
                    }}
                    type="button"
                >
                    <Icon icon={grid ? 'list' : 'grid'} size="lg" />
                </button>
            }
            title="Library"
        >
            <PhoneSearchBar placeholder="Search your library" />
            <div className={styles.chips}>
                {chips.map((m) => (
                    <button
                        className={styles.chip}
                        key={m.label}
                        onClick={() => navigate(m.to)}
                        type="button"
                    >
                        <Icon className={styles.icon} icon={m.icon} size="sm" /> {m.label}
                    </button>
                ))}
            </div>
            <div className={styles.segments} role="tablist">
                {(['albums', 'artists', 'playlists'] as Kind[]).map((k) => (
                    <button
                        aria-selected={kind === k}
                        className={kind === k ? styles.segmentOn : styles.segment}
                        key={k}
                        onClick={() => {
                            setKind(k);
                            keep(KIND_KEY, k);
                        }}
                        role="tab"
                        type="button"
                    >
                        {k[0].toUpperCase() + k.slice(1)}
                    </button>
                ))}
            </div>
            {kind === 'playlists' && (
                <div className={styles.chips}>
                    <button
                        className={styles.chip}
                        onClick={(e) => openCreatePlaylistModal(server, e)}
                        type="button"
                    >
                        <Icon className={styles.icon} icon="plus" size="sm" /> New playlist
                    </button>
                </div>
            )}
            {sail ? (
                <SailLibraryItems grid={grid} items={items} itemType={itemType} />
            ) : (
                <div className={grid ? styles.grid : styles.list}>
                    {items.map((it) => (
                        <button
                            className={grid ? styles.card : styles.songRow}
                            key={it.id}
                            onClick={() => navigate(it.to)}
                            type="button"
                        >
                            <ItemImage
                                className={
                                    grid
                                        ? kind === 'artists'
                                            ? styles.cardRound
                                            : styles.cardImage
                                        : styles.rowImage
                                }
                                containerClassName={grid ? undefined : styles.rowImage}
                                id={it.imageId}
                                itemType={itemType}
                                type={grid ? 'itemCard' : 'table'}
                            />
                            <span className={grid ? styles.cardText : styles.rowText}>
                                {it.name}
                                {it.sub && <small>{it.sub}</small>}
                            </span>
                        </button>
                    ))}
                </div>
            )}
            <div className={styles.more} ref={setMore}>
                {list.isFetching ? 'Loading...' : !items.length ? 'Nothing here yet' : ''}
            </div>
        </TabPage>
    );
};

// ---------- the top of Home on phones: search, and (0.16) the Library as a part of Home (it used to be a
// tab of its own; Favorites has that tab now) ----------
const LIBRARY_TILES: { icon: Parameters<typeof Icon>[0]['icon']; label: string; to: string }[] = [
    { icon: 'album', label: 'Albums', to: `${AppRoute.PHONE_LIBRARY}?kind=albums` },
    { icon: 'artist', label: 'Artists', to: `${AppRoute.PHONE_LIBRARY}?kind=artists` },
    { icon: 'playlist', label: 'Playlists', to: `${AppRoute.PHONE_LIBRARY}?kind=playlists` },
    { icon: 'itemSong', label: 'Songs', to: AppRoute.LIBRARY_SONGS },
    { icon: 'audioLines', label: 'Instrumentals', to: AppRoute.LIBRARY_INSTRUMENTALS },
    { icon: 'disc', label: 'Versions', to: AppRoute.LIBRARY_VERSIONS },
    { icon: 'radio', label: 'Radio', to: AppRoute.RADIO },
    { icon: 'podcast', label: 'Podcasts', to: AppRoute.SOUR_PODCASTS },
    { icon: 'download', label: 'Downloads', to: AppRoute.PHONE_OFFLINE },
];

export const PhoneHomeTop = () => {
    const navigate = useNavigate();
    // (0.17) on the Sail Home (the page brings the Sail tokens)
    const sail = useIsSailPhone();
    return (
        <div className={clsx(styles.homeTop, sail && styles.sail)}>
            <PhoneSearchBar />
            <section aria-label="Library" className={styles.librarySection}>
                <h2>Library</h2>
                <div className={styles.tiles}>
                    {LIBRARY_TILES.map((t) => (
                        <button
                            className={styles.tile}
                            key={t.label}
                            onClick={() => navigate(t.to)}
                            type="button"
                        >
                            <Icon className={styles.icon} icon={t.icon} size="lg" />
                            <span>{t.label}</span>
                        </button>
                    ))}
                </div>
            </section>
            <div className={styles.chips}>
                <button
                    className={styles.chip}
                    onClick={() => navigate(AppRoute.PHONE_TV)}
                    type="button"
                >
                    <Icon className={styles.icon} icon="tv" size="sm" /> TV party
                </button>
                <button
                    className={styles.chip}
                    onClick={() => navigate(AppRoute.SOUR_LIBRARY)}
                    type="button"
                >
                    <Icon className={styles.icon} icon="grid" size="sm" /> Cover wall and tools
                </button>
            </div>
        </div>
    );
};

// ---------- Sour Player TV, inside the app: the party page from Hermes Music. With Screen Mirroring, AirPlay
// or a cable, the app puts the party's big picture on the TV and keeps the buttons on the phone ----------
export const PhoneTV = () => {
    const url = useHermesUrl();
    const navigate = useNavigate();
    const player = usePlayer();
    const [screens, setScreens] = useState(0);
    useEffect(() => {
        if (!url) return undefined;
        // the party plays its own music: the app's player stops while it's open
        player.mediaPause();
        const onMessage = (e: MessageEvent) => {
            if (!e.origin || !url.startsWith(e.origin)) return; // only Hermes Music's TV page
            const tv = (e.data as { sourtv?: { auth?: null | string; code?: null | string } })
                ?.sourtv;
            if (!tv) return;
            const address = tv.code
                ? `${url}/tv/?screen=${encodeURIComponent(tv.code)}${tv.auth ? `&a=${encodeURIComponent(tv.auth)}` : ''}`
                : null;
            sourMedia('tvShow', { url: address })
                .then((r: { screens?: number }) => setScreens(r?.screens ?? 0))
                .catch(() => {});
        };
        window.addEventListener('message', onMessage);
        const off = onSourMedia('tv', (d: { screens?: number }) => setScreens(d?.screens ?? 0));
        // (0.16) while the party is open here, its music is the only one: the lock screen's play button (or
        // the little player) used to start the app's own song next to it, like two apps at once
        const quiet = usePlayerStoreBase.subscribe(
            (s) => s.player.status,
            (status) => {
                if (status !== PlayerStatus.PLAYING) return;
                usePlayerStoreBase.getState().mediaPause();
                toast.info({ message: 'The TV party is playing: leave it to play here' });
            },
        );
        return () => {
            quiet();
            window.removeEventListener('message', onMessage);
            off();
            sourMedia('tvShow', { url: null }).catch(() => {});
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [url]);
    if (!url) {
        return (
            <TabPage title="TV party">
                <p className={styles.note}>
                    TV parties run on Hermes Music: add it first (You, then Settings).
                </p>
            </TabPage>
        );
    }
    return (
        <div className={styles.tv}>
            <div className={styles.tvBar}>
                <button className={styles.back} onClick={() => navigate(-1)} type="button">
                    <Icon icon="arrowLeftS" size="md" /> Back
                </button>
                <span>
                    {screens > 0
                        ? 'The party is on the TV'
                        : isNativeApp()
                          ? 'Turn on Screen Mirroring (or plug in the TV) to show it big'
                          : ''}
                </span>
            </div>
            <iframe
                allow="autoplay; fullscreen"
                className={styles.tvFrame}
                src={`${url}/tv/?app=1&parent=${encodeURIComponent(window.location.origin)}`}
                title="Sour Player TV"
            />
        </div>
    );
};

// ---------- Friends: the people list (profiles, who's online and what they're playing), and (0.16) Group
// Play, which had a tab of its own ----------
const GroupPlayCard = () => {
    const code = useGroupPlayStore((s) => s.code);
    const group = useGroupPlayStore((s) => (s.state && !s.state.ended ? s.state : null));
    const inGroup = !!code && !!group;
    return (
        <button
            className={inGroup ? styles.groupCardOn : styles.groupCard}
            onClick={() => useGroupPlayStore.setState({ panelOpen: true })}
            type="button"
        >
            <span className={styles.groupIcon}>
                <Icon icon="groupPlay" size="lg" />
            </span>
            <span className={styles.rowText}>
                {inGroup ? `Group Play: ${group.name}` : 'Group Play'}
                <small>
                    {inGroup
                        ? `${group.members.length} listening together - open it`
                        : 'Listen together: start a group or join one'}
                </small>
            </span>
            <Icon icon="arrowRightS" size="md" />
        </button>
    );
};

export const PhonePeople = () => {
    const navigate = useNavigate();
    // (this page is the Friends page on computers too: only phones lost their Group tab)
    const phone = useIsMobile();
    return (
        <TabPage
            right={
                <button
                    className={styles.secondary}
                    onClick={() => navigate(AppRoute.SOUR_HUB)}
                    type="button"
                >
                    <Icon icon="sparkles" pixel="achievement" size="sm" /> Hub
                </button>
            }
            title="Friends"
        >
            {phone && <GroupPlayCard />}
            <PeoplePanel />
        </TabPage>
    );
};
