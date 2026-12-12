import { useQuery, UseSuspenseQueryOptions } from '@tanstack/react-query';
import clsx from 'clsx';
import {
    CSSProperties,
    memo,
    MouseEvent,
    Suspense,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { Link } from 'react-router';

import styles from './sail-playlist-banners.module.css';

import { api } from '/@/renderer/api';
import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { getTitlePath } from '/@/renderer/components/item-list/helpers/get-title-path';
import { useItemListInfiniteLoader } from '/@/renderer/components/item-list/helpers/item-list-infinite-loader';
import { useItemListScrollPersist } from '/@/renderer/components/item-list/helpers/use-item-list-scroll-persist';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { useIsPlayerFetching, usePlayer } from '/@/renderer/features/player/context/player-context';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { openCreatePlaylistModal } from '/@/renderer/features/playlists/components/create-playlist-form';
import { usePlaylistListFilters } from '/@/renderer/features/playlists/hooks/use-playlist-list-filters';
import { plural } from '/@/renderer/features/shared/sail/sail-list';
import { type PlaylistTheme, type SourProfile } from '/@/renderer/features/sour/api/sour-api';
import { ProfileAvatar } from '/@/renderer/features/sour/components/profile-bits';
import { useSourProfiles } from '/@/renderer/features/sour/store/sour.store';
import { useDragDrop } from '/@/renderer/hooks/use-drag-drop';
import { useCurrentServer } from '/@/renderer/store';
import { formatDurationString } from '/@/renderer/utils';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem, Playlist, PlaylistListQuery } from '/@/shared/types/domain-types';
import { DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';
import { ItemListKey, Play } from '/@/shared/types/types';

/*
 * (0.17) Playlists in the Sail look on computers: one wide banner per playlist instead of a grid or a table.
 * Behind each banner is the playlist's own Theme picture (the one its page and the Sour Stage show), dimmed
 * so the words stay readable; without one, a soft blurred copy of its cover. On it: the cover (with a play
 * button on hover), the name in large letters, how many songs, and at the right end whose playlist it is.
 * The list is the same one the old grid loaded (same sort, search, refresh and count), a page at a time.
 * Like the old cards, banners can be picked with Ctrl or Shift and a click (the right-click menu then acts on
 * all of them) and dragged onto the queue or a playlist.
 */

// playlists asked for at a time
const PAGE = 100;
// the gap between two banners in px (.list in the CSS)
const GAP = 12;
// banners this far outside the window already get their pictures
const AHEAD = 4;

// a playlist's Theme as the list of all of them gives it (Hermes Music: /api/playlist-themes)
type ListedTheme = Pick<PlaylistTheme, 'focusX' | 'focusY' | 'image' | 'zoom'> & { id: string };

type Query = Omit<PlaylistListQuery, 'limit' | 'startIndex'>;

// every playlist's Theme in one request (shared with the Sour Stage: the same question, asked once)
const usePlaylistThemes = () => {
    const hermes = useHermesUrl();
    const themes = useQuery({
        enabled: !!hermes,
        queryFn: async () => {
            const res = await fetch(`${hermes}/api/playlist-themes`);
            const json = res.ok ? await res.json() : [];
            return (Array.isArray(json) ? json : []) as ListedTheme[];
        },
        queryKey: ['sour-playlist-themes', hermes],
        // a Theme changed on a playlist's page shows when you come back here
        refetchOnMount: 'always',
        retry: false,
        staleTime: 60000,
    }).data;
    return useMemo(() => {
        const byId = new Map<string, ListedTheme>();
        for (const theme of themes ?? []) {
            if (theme && theme.id && theme.image) byId.set(String(theme.id), theme);
        }
        return byId;
    }, [themes]);
};

// Sour profiles by the music-server account they belong to (a playlist's owner is that account's name)
const useProfilesByAccount = () => {
    const profiles = useSourProfiles().data;
    return useMemo(() => {
        const byAccount = new Map<string, SourProfile>();
        for (const profile of profiles ?? []) {
            if (profile?.account) byAccount.set(profile.account.toLowerCase(), profile);
        }
        return byAccount;
    }, [profiles]);
};

// the Theme picture placed the way it was framed (the same as the Sour Stage and the playlist's page)
const pictureUrl = (hermes: string, theme: ListedTheme) =>
    `${hermes}/api/playlist-themes/${encodeURIComponent(theme.id)}/image?v=${theme.image}`;

const pictureStyle = (url: string, theme: ListedTheme): CSSProperties => {
    const x = theme.focusX ?? 50;
    const y = theme.focusY ?? 50;
    const zoom = theme.zoom ?? 100;
    return {
        backgroundImage: `url("${url}")`,
        backgroundPosition: `${x}% ${y}%`,
        transform: zoom > 100 ? `scale(${zoom / 100})` : undefined,
        transformOrigin: `${x}% ${y}%`,
    };
};

interface BannerProps {
    // what a drag that starts on this banner carries (every picked banner when this is one of them)
    getDragged: (playlist: Playlist) => Playlist[];
    hermes: string;
    index: number;
    // in or close to the window: its pictures may load
    near: boolean;
    onMenu: (playlist: Playlist, e: MouseEvent<HTMLElement>) => void;
    // a click with Ctrl, Cmd or Shift held: pick this banner instead of opening it
    onPick: (playlist: Playlist, index: number, e: MouseEvent<HTMLElement>) => void;
    onPlay: (playlist: Playlist) => void;
    picked: boolean;
    playlist: Playlist;
    profile?: SourProfile;
    theme?: ListedTheme;
}

const Banner = memo(
    ({
        getDragged,
        hermes,
        index,
        near,
        onMenu,
        onPick,
        onPlay,
        picked,
        playlist,
        profile,
        theme,
    }: BannerProps) => {
        // once a banner has been near the window it keeps its pictures
        const [seen, setSeen] = useState(near);
        if (near && !seen) setSeen(true);

        const busy = useIsPlayerFetching();
        const hasCover = !!(playlist.imageId || playlist.imageUrl);
        const themeUrl = theme && hermes ? pictureUrl(hermes, theme) : '';
        // a Theme picture that didn't load (Hermes Music away, or the picture was removed): the cover instead
        const [failed, setFailed] = useState('');
        useEffect(() => {
            if (!seen || !themeUrl) return undefined;
            const probe = new Image();
            probe.onerror = () => setFailed(themeUrl);
            probe.src = themeUrl;
            return () => {
                probe.onerror = null;
            };
        }, [seen, themeUrl]);
        const backdrop = themeUrl && failed !== themeUrl ? 'theme' : hasCover ? 'cover' : 'plain';

        // dragged like a playlist card: onto the queue, or onto a playlist in the list at the side
        const drag = useMemo(
            () => ({
                getId: () => getDragged(playlist).map((p) => p.id),
                getItem: () => getDragged(playlist),
                itemType: LibraryItem.PLAYLIST,
                operation: [DragOperation.ADD],
                target: DragTarget.ALBUM,
            }),
            [getDragged, playlist],
        );
        const { isDragging, ref } = useDragDrop<HTMLElement>({ drag, isEnabled: true });
        const path = getTitlePath(LibraryItem.PLAYLIST, playlist.id) ?? '';
        const owner = playlist.owner?.trim() || '';

        const facts = [
            typeof playlist.songCount === 'number' ? plural(playlist.songCount, 'song') : null,
            playlist.duration ? formatDurationString(playlist.duration) : null,
            playlist.rules ? 'Smart playlist' : null,
        ].filter(Boolean);

        return (
            <article
                className={clsx(
                    styles.banner,
                    backdrop === 'plain' && styles.plain,
                    isDragging && styles.dragging,
                )}
                data-backdrop={backdrop}
                data-banner
                data-picked={picked || undefined}
                onContextMenu={(e) => onMenu(playlist, e)}
                ref={ref}
                role="listitem"
            >
                {backdrop !== 'plain' && (
                    <>
                        <div aria-hidden className={styles.back}>
                            {backdrop === 'theme' && theme
                                ? seen && (
                                      <div
                                          className={styles.picture}
                                          style={pictureStyle(themeUrl, theme)}
                                      />
                                  )
                                : seen && (
                                      <ItemImage
                                          className={styles.backImage}
                                          containerClassName={styles.backCover}
                                          enableDebounce={false}
                                          id={playlist.imageId}
                                          includeLoader={false}
                                          includeUnloader={false}
                                          itemType={LibraryItem.PLAYLIST}
                                          src={playlist.imageUrl}
                                          type="itemCard"
                                      />
                                  )}
                        </div>
                        <div aria-hidden className={styles.tint} />
                        <div aria-hidden className={styles.shade} />
                    </>
                )}
                <div className={styles.cover}>
                    <ItemImage
                        className={styles.coverImage}
                        containerClassName={styles.coverBox}
                        dominantColor={playlist.dominantColor}
                        enableDebounce={false}
                        id={playlist.imageId}
                        itemType={LibraryItem.PLAYLIST}
                        src={playlist.imageUrl}
                        thumbHash={playlist.thumbHash}
                        type="itemCard"
                    />
                </div>
                <div className={styles.text}>
                    <div className={styles.name}>{playlist.name}</div>
                    {facts.length > 0 && <div className={styles.facts}>{facts.join(' · ')}</div>}
                </div>
                {owner && (
                    <div className={styles.owner} title={`Made by ${profile?.name || owner}`}>
                        <ProfileAvatar
                            profile={profile ?? { avatar: 0, id: '', name: owner }}
                            size={56}
                        />
                        <span className={styles.ownerName}>{owner}</span>
                    </div>
                )}
                {/* the whole banner opens the playlist (the link lies over it; only Play sits above) */}
                <Link
                    aria-label={`Open ${playlist.name}${picked ? ' (selected)' : ''}`}
                    className={styles.open}
                    draggable={false}
                    onClick={(e) => {
                        if (e.ctrlKey || e.metaKey || e.shiftKey) onPick(playlist, index, e);
                    }}
                    state={{ item: playlist }}
                    title={playlist.name}
                    to={path}
                />
                <button
                    aria-label={`Play ${playlist.name}`}
                    className={styles.play}
                    disabled={busy}
                    onClick={() => onPlay(playlist)}
                    title="Play"
                    type="button"
                >
                    <Icon icon="mediaPlay" size={22} />
                </button>
            </article>
        );
    },
);

Banner.displayName = 'SailPlaylistBanner';

// a banner that hasn't arrived yet
const Ghost = () => (
    <div aria-hidden className={styles.ghost} data-banner>
        <span className={styles.ghostCover} />
        <span className={styles.ghostLines}>
            <span className={styles.ghostLine} />
            <span className={clsx(styles.ghostLine, styles.ghostShort)} />
        </span>
    </div>
);

// the page while the list is being counted (or searched again)
const Loading = () => (
    <div aria-busy aria-label="Loading playlists" className={styles.scroller}>
        <div className={styles.list}>
            {Array.from({ length: 6 }, (_, i) => (
                <Ghost key={i} />
            ))}
        </div>
    </div>
);

const BannerList = ({ query, serverId }: { query: Query; serverId: string }) => {
    const server = useCurrentServer();
    const hermes = useHermesUrl();
    const player = usePlayer();
    const themes = usePlaylistThemes();
    const profiles = useProfilesByAccount();

    const listCountQuery = playlistsQueries.listCount({
        query: { ...query },
        serverId,
    }) as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>;

    const { getItem, itemCount, onRangeChanged } = useItemListInfiniteLoader({
        eventKey: ItemListKey.PLAYLIST,
        itemsPerPage: PAGE,
        itemType: LibraryItem.PLAYLIST,
        listCountQuery,
        listQueryFn: api.controller.getPlaylistList,
        query,
        serverId,
    });

    const { handleOnScrollEnd, scrollOffset } = useItemListScrollPersist({ enabled: true });

    const scroller = useRef<HTMLDivElement>(null);
    // the banners in the window right now (by their place in the list)
    const [range, setRange] = useState({ start: 0, stop: 12 });

    // the banners picked with Ctrl or Shift and a click, and where a Shift-click counts from
    const [picked, setPicked] = useState<ReadonlyMap<string, Playlist>>(() => new Map());
    const anchor = useRef<null | number>(null);
    const pickedNow = useRef(picked);
    useLayoutEffect(() => {
        pickedNow.current = picked;
    }, [picked]);
    const hasPicked = picked.size > 0;
    const clearPicked = useCallback(() => {
        anchor.current = null;
        setPicked((now) => (now.size ? new Map() : now));
    }, []);

    // Escape or a plain click anywhere lets go of them (a click in the menu too: it already has its playlists)
    useEffect(() => {
        if (!hasPicked) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') clearPicked();
        };
        const onClick = (e: globalThis.MouseEvent) => {
            if (!e.ctrlKey && !e.metaKey && !e.shiftKey) clearPicked();
        };
        document.addEventListener('keydown', onKey);
        document.addEventListener('click', onClick);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('click', onClick);
        };
    }, [clearPicked, hasPicked]);

    // coming back to the page: where it was left
    useLayoutEffect(() => {
        if (scrollOffset && scroller.current) scroller.current.scrollTop = scrollOffset;
    }, [scrollOffset]);

    // a new sort or search starts at the top
    const lastQuery = useRef(query);
    useEffect(() => {
        if (lastQuery.current === query) return;
        lastQuery.current = query;
        if (scroller.current) scroller.current.scrollTop = 0;
        clearPicked();
    }, [clearPicked, query]);

    // which banners are in the window: every banner has the same height, so it is plain arithmetic.
    // The list isn't there while the page is empty, so this starts again when the first playlists arrive.
    const hasList = itemCount > 0;
    useEffect(() => {
        const el = scroller.current;
        if (!el) return;
        let frame = 0;
        let save: ReturnType<typeof setTimeout> | undefined;
        const measure = () => {
            frame = 0;
            const first = el.querySelector<HTMLElement>('[data-banner]');
            const pitch = (first?.offsetHeight || 132) + GAP;
            const start = Math.max(0, Math.floor(el.scrollTop / pitch));
            const stop = Math.max(start, Math.ceil((el.scrollTop + el.clientHeight) / pitch));
            setRange((now) => (now.start === start && now.stop === stop ? now : { start, stop }));
        };
        const queue = () => {
            if (!frame) frame = requestAnimationFrame(measure);
        };
        const onScroll = () => {
            queue();
            clearTimeout(save);
            save = setTimeout(() => handleOnScrollEnd(el.scrollTop), 200);
        };
        measure();
        el.addEventListener('scroll', onScroll, { passive: true });
        const resize = new ResizeObserver(queue);
        resize.observe(el);
        return () => {
            el.removeEventListener('scroll', onScroll);
            resize.disconnect();
            if (frame) cancelAnimationFrame(frame);
            clearTimeout(save);
        };
    }, [handleOnScrollEnd, hasList]);

    // load the page of playlists the window is showing (and the next one when it gets close)
    useEffect(() => {
        if (itemCount < 1) return;
        onRangeChanged({
            startIndex: Math.min(range.start, itemCount - 1),
            stopIndex: Math.min(range.stop, itemCount - 1),
        });
    }, [itemCount, onRangeChanged, range]);

    const play = (playlist: Playlist) =>
        player.addToQueueByFetch(
            playlist._serverId || serverId,
            [playlist.id],
            LibraryItem.PLAYLIST,
            Play.NOW,
        );

    const pick = (playlist: Playlist, index: number, e: MouseEvent<HTMLElement>) => {
        // the banner is a link: with a key held it is picked, not opened (in a new window)
        e.preventDefault();
        const from = anchor.current;
        if (e.shiftKey && from !== null) {
            // Shift: everything from the last picked banner to this one
            const range = new Map<string, Playlist>(e.ctrlKey || e.metaKey ? picked : undefined);
            for (let i = Math.min(from, index); i <= Math.max(from, index); i += 1) {
                const item = getItem(i) as Playlist | undefined;
                if (item) range.set(item.id, item);
            }
            setPicked(range);
            return;
        }
        anchor.current = index;
        const next = new Map(picked);
        if (!next.delete(playlist.id)) next.set(playlist.id, playlist);
        setPicked(next);
    };

    const menu = (playlist: Playlist, e: MouseEvent<HTMLElement>) => {
        e.preventDefault();
        // on a picked banner the menu is for all of them, anywhere else for that one playlist alone
        const all = picked.has(playlist.id) ? [...picked.values()] : [playlist];
        if (!picked.has(playlist.id)) clearPicked();
        ContextMenuController.call({
            cmd: { items: all, type: LibraryItem.PLAYLIST },
            event: e,
        });
    };

    const getDragged = useCallback((playlist: Playlist) => {
        const now = pickedNow.current;
        return now.has(playlist.id) ? [...now.values()] : [playlist];
    }, []);

    if (itemCount < 1) {
        return (
            <div className={styles.empty}>
                <p className={styles.emptyLine}>
                    {query.searchTerm
                        ? 'No playlist matches that search.'
                        : 'No playlists yet. Make the first one and fill it with songs.'}
                </p>
                {!query.searchTerm && (
                    <button
                        className={styles.emptyButton}
                        onClick={(e) => openCreatePlaylistModal(server, e)}
                        type="button"
                    >
                        <Icon icon="plus" size="sm" />
                        New playlist
                    </button>
                )}
            </div>
        );
    }

    return (
        <div className={styles.scroller} ref={scroller}>
            <div className={styles.list} role="list">
                {Array.from({ length: itemCount }, (_, index) => {
                    const playlist = getItem(index) as Playlist | undefined;
                    if (!playlist) return <Ghost key={`waiting-${index}`} />;
                    return (
                        <Banner
                            getDragged={getDragged}
                            hermes={hermes}
                            index={index}
                            key={playlist.id}
                            near={index >= range.start - AHEAD && index <= range.stop + AHEAD}
                            onMenu={menu}
                            onPick={pick}
                            onPlay={play}
                            picked={picked.has(playlist.id)}
                            playlist={playlist}
                            profile={
                                playlist.owner
                                    ? profiles.get(playlist.owner.trim().toLowerCase())
                                    : undefined
                            }
                            theme={themes.get(playlist.id)}
                        />
                    );
                })}
            </div>
        </div>
    );
};

export const SailPlaylistBanners = () => {
    const server = useCurrentServer();
    const { query } = usePlaylistListFilters();
    return (
        <Suspense fallback={<Loading />}>
            <BannerList query={query} serverId={server.id} />
        </Suspense>
    );
};
