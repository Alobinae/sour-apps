import type { ContextType, ReactNode } from 'react';

import { useMediaQuery } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { RefObject, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';

import styles from './sail-playlist-detail.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { ListContext, useListContext } from '/@/renderer/context/list-context';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { PlaylistDetailSongListContent } from '/@/renderer/features/playlists/components/playlist-detail-song-list-content';
import { ImageUploadOverlay } from '/@/renderer/features/playlists/components/playlist-detail-song-list-header';
import { openUpdatePlaylistModal } from '/@/renderer/features/playlists/components/update-playlist-modal';
import { useUploadPlaylistImage } from '/@/renderer/features/playlists/mutations/upload-playlist-image-mutation';
import { SailPlaylistToolbar } from '/@/renderer/features/playlists/sail/sail-playlist-toolbar';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { ListWithSidebarContainer } from '/@/renderer/features/shared/components/list-with-sidebar-container';
import {
    openAddToPlaylist,
    SailAction,
    SailAddMenu,
    SailCover,
    SailDetailTop,
    SailGlow,
} from '/@/renderer/features/shared/sail-detail/sail-detail';
import detail from '/@/renderer/features/shared/sail-detail/sail-detail.module.css';
import { useIsSailPhone } from '/@/renderer/features/shared/sail/use-sail-desktop';
import { getPlaylistLeafName } from '/@/renderer/features/sidebar/components/playlist-folder-tree';
import { applyPlaylistCrossfade } from '/@/renderer/features/sour/components/look';
import {
    openPlaylistTheme,
    PlaylistThemed,
    usePlaylistTheme,
} from '/@/renderer/features/sour/components/playlist-theme';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useCurrentServer,
    usePermissions,
    useSidebarPlaylistFolders,
    useSidebarPlaylistFolderSeparator,
} from '/@/renderer/store';
import { formatDurationString } from '/@/renderer/utils';
import { replaceURLWithHTMLLinks } from '/@/renderer/utils/linkify';
import { hasFeature } from '/@/shared/api/utils';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Spoiler } from '/@/shared/components/spoiler/spoiler';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import { LibraryItem, Playlist, Song } from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';
import { Play } from '/@/shared/types/types';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// a playlist without a picture of its own: the covers of its first four albums
const mosaicSongs = (songs: Song[]) => {
    const seen = new Set<string>();
    const picked: Song[] = [];
    for (const song of songs) {
        const key = song.albumId || song.imageId || song.id;
        if (!song.imageId && !song.imageUrl) continue;
        if (seen.has(key)) continue;
        seen.add(key);
        picked.push(song);
        if (picked.length === 4) break;
    }
    return picked;
};

// (fewer than four different albums: the first one's cover fills the square)
const Mosaic = ({ songs }: { songs: Song[] }) => {
    const tiles = songs.length >= 4 ? songs : songs.slice(0, 1);
    return (
        <div className={clsx(detail.mosaic, tiles.length < 4 && detail.mosaicOne)}>
            {tiles.map((song) => (
                <ItemImage
                    alt=""
                    className={detail.coverImage}
                    containerClassName={detail.coverImage}
                    draggable={false}
                    enableViewport={false}
                    id={song.imageId}
                    itemType={LibraryItem.SONG}
                    key={song.id}
                    src={song.imageUrl}
                    type="itemCard"
                />
            ))}
        </div>
    );
};

const SailPlaylistTop = ({
    compact,
    isSmartPlaylist,
    mosaic,
    playlist,
    playlistId,
}: {
    compact: boolean;
    isSmartPlaylist: boolean;
    // the playlist's own albums for its cover (empty when it has a picture of its own)
    mosaic: Song[];
    playlist: Playlist | undefined;
    playlistId: string;
}) => {
    const server = useCurrentServer();
    const { listData, mode, setMode } = useListContext();
    const player = usePlayer();
    const uploadImage = useUploadPlaylistImage({});
    const foldersEnabled = useSidebarPlaylistFolders();
    const folderSeparator = useSidebarPlaylistFolderSeparator();
    const { userId, ...permissions } = usePermissions();
    // phones: Play and Shuffle with their words, the other buttons round (they'd fill three rows otherwise)
    const phone = useIsSailPhone();
    const small = compact || phone;

    const songs = (listData ?? []) as Song[];
    const name = playlist?.name
        ? foldersEnabled
            ? getPlaylistLeafName(playlist.name, folderSeparator)
            : playlist.name
        : '';
    const description = playlist?.description?.trim();
    // someone else's public playlist: only an admin may change it (as in its right-click menu)
    const canEdit =
        permissions.playlists.editPublic || !(playlist?.public && playlist.ownerId !== userId);
    const canUpload =
        hasFeature(server, ServerFeature.PLAYLIST_IMAGE_UPLOAD) && !!playlist?._serverId;

    // the songs as they are listed (search, filters and sort applied), with the playlist's own crossfade
    const play = (type: Play) => {
        applyPlaylistCrossfade(
            playlistId,
            songs.map((song) => song.id),
        );
        player.addToQueueByData(songs, type);
    };

    const upload = async (file: File) => {
        if (!playlist?._serverId) return;
        const buffer = await file.arrayBuffer();
        uploadImage.mutate({
            apiClientProps: { serverId: playlist._serverId },
            body: { image: new Uint8Array(buffer) },
            query: { id: playlist.id },
        });
    };

    // (the owner goes in this line too: the top stays short, so the song list under it keeps its room)
    const meta: ReactNode[] = [
        playlist?.owner ? `Made by ${playlist.owner}` : null,
        plural(playlist?.songCount ?? songs.length, 'song'),
        playlist?.duration ? formatDurationString(playlist.duration) : null,
        playlist?.public === true ? 'Public' : playlist?.public === false ? 'Private' : null,
    ].filter(Boolean);

    return (
        <SailDetailTop
            actions={
                <>
                    <SailAction
                        compact={compact}
                        disabled={!songs.length}
                        icon="mediaPlay"
                        kind="play"
                        label="Play"
                        onClick={() => play(Play.NOW)}
                    />
                    <SailAction
                        compact={compact}
                        disabled={!songs.length}
                        icon="mediaShuffle"
                        label="Shuffle"
                        onClick={() => play(Play.SHUFFLE)}
                    />
                    <SailAddMenu
                        compact={small}
                        onAddToPlaylist={() =>
                            openAddToPlaylist(LibraryItem.PLAYLIST, [playlistId])
                        }
                        onPlay={play}
                    />
                    {playlist && canEdit && (
                        <SailAction
                            compact={small}
                            icon="edit"
                            label="Edit details"
                            onClick={() => openUpdatePlaylistModal({ playlist })}
                        />
                    )}
                    {mode !== 'edit' && (
                        <SailAction
                            compact={small}
                            icon={isSmartPlaylist ? 'queryBuilder' : 'dragVertical'}
                            label={isSmartPlaylist ? 'Edit rules' : 'Reorder songs'}
                            onClick={() => setMode?.('edit')}
                        />
                    )}
                    <SailAction
                        compact={small}
                        icon="palette"
                        label="Theme"
                        onClick={() => openPlaylistTheme(playlistId)}
                    />
                    <SailAction
                        disabled={!playlist}
                        icon="ellipsisHorizontal"
                        label="More"
                        onClick={(event) => {
                            if (!playlist) return;
                            ContextMenuController.call({
                                cmd: { items: [playlist], type: LibraryItem.PLAYLIST },
                                event,
                            });
                        }}
                        showLabel={false}
                    />
                </>
            }
            compact={compact}
            cover={
                <SailCover
                    blurHash={playlist?.blurHash}
                    dominantColor={playlist?.dominantColor}
                    fallback={mosaic.length ? <Mosaic songs={mosaic} /> : undefined}
                    imageId={playlist?.imageId}
                    imageUrl={playlist?.imageUrl}
                    itemType={LibraryItem.PLAYLIST}
                    onFileDrop={canUpload ? upload : undefined}
                    overlay={
                        canUpload && !compact ? (
                            <ImageUploadOverlay data={playlist} onUploadFile={upload} />
                        ) : undefined
                    }
                    thumbHash={playlist?.thumbHash}
                />
            }
            description={
                description ? (
                    <Spoiler hideLabel="Less" maxHeight={22} showLabel="More">
                        {replaceURLWithHTMLLinks(description)}
                    </Spoiler>
                ) : undefined
            }
            eyebrow={
                <Link to={AppRoute.PLAYLISTS}>
                    {isSmartPlaylist ? 'Smart playlist' : 'Playlist'}
                </Link>
            }
            key={compact ? 'slim' : 'full'}
            meta={meta}
            size="medium"
            title={name}
        />
    );
};

// The top gets slim while the songs are scrolled down (and back when they're scrolled to the top), so a
// small window still shows plenty of the list. Only lists that stay scrollable once the top is slim do it
// (more to scroll than the whole top is tall), so the page never flips back and forth.
const useScrolledDown = (head: RefObject<HTMLDivElement | null>) => {
    const [scrolled, setScrolled] = useState(false);
    const [element, setElement] = useState<HTMLDivElement | null>(null);
    // the songs' own scroller (the last one that scrolled up and down)
    const scroller = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (!element) return undefined;
        let frame = 0;
        const onScroll = (event: Event) => {
            const target = event.target;
            if (!(target instanceof HTMLElement)) return;
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                const room = target.scrollHeight - target.clientHeight;
                // the table's header rows only move sideways: not what we're after (but the songs' own
                // list getting too short to scroll, after a search or a filter, is back at its top)
                if (room < 2) {
                    if (target === scroller.current) setScrolled(false);
                    return;
                }
                scroller.current = target;
                if (target.scrollTop <= 4) setScrolled(false);
                else if (target.scrollTop > 96 && room > (head.current?.offsetHeight ?? 420))
                    setScrolled(true);
            });
        };
        element.addEventListener('scroll', onScroll, { capture: true, passive: true });
        return () => {
            cancelAnimationFrame(frame);
            element.removeEventListener('scroll', onScroll, true);
        };
    }, [element, head]);

    const ref = useCallback((node: HTMLDivElement | null) => setElement(node), []);
    const reset = useCallback(() => setScrolled(false), []);
    // after the list was replaced (songs or albums, a search, the sort, a refresh) no scroll event may come:
    // a new list starts at its top, a short one can't scroll. So look at the scroller itself.
    const recheck = useCallback(() => {
        const node = scroller.current;
        if (
            !node?.isConnected ||
            node.scrollTop <= 4 ||
            node.scrollHeight - node.clientHeight < 2
        ) {
            setScrolled(false);
        }
    }, []);
    return { recheck, ref, reset, scrolled };
};

interface SailPlaylistBodyProps {
    editActions?: ReactNode;
    isSmartPlaylist: boolean;
    playlistId: string;
    queryEditor?: ReactNode;
    sidebar: ReactNode;
}

const SailPlaylistBody = ({
    editActions,
    isSmartPlaylist,
    playlistId,
    queryEditor,
    sidebar,
}: SailPlaylistBodyProps) => {
    const server = useCurrentServer();
    const location = useLocation();
    const { listData, listKey, mode } = useListContext();
    const detailQuery = useQuery({
        ...playlistsQueries.detail({ query: { id: playlistId }, serverId: server?.id }),
        placeholderData: location.state?.item,
    });
    const playlist = detailQuery.data as Playlist | undefined;
    // the whole playlist in its own order (the same songs the list below loads), not what the search, the
    // filters and the sort leave: the cover and the glow show the playlist, not the current view
    const songsQuery = useQuery(
        playlistsQueries.songList({ query: { id: playlistId }, serverId: server?.id }),
    );
    const hasPicture = !!playlist?.imageId || !!playlist?.imageUrl;
    const mosaic = hasPicture ? [] : mosaicSongs(songsQuery.data?.items ?? []);
    const theme = usePlaylistTheme(playlistId).data;
    const head = useRef<HTMLDivElement>(null);
    const list = useScrolledDown(head);
    // the same "hide the top" choice the older playlist page keeps (its collapse button)
    const [hidden, setHidden] = useLocalStorage<boolean>({
        defaultValue: false,
        key: 'playlist-header-collapsed',
    });
    // short windows (and narrow, not very tall ones) start with the slim top; the bar's arrow still shows
    // the big one for a while (read on the first render, so a short window never paints the big top first)
    const short = useMediaQuery(
        '(max-height: 680px), (max-width: 899px) and (max-height: 800px)',
        undefined,
        { getInitialValueInEffect: false },
    );
    const [bigOnShort, setBigOnShort] = useState(false);
    const collapsed = short ? !bigOnShort : hidden;
    const compact = collapsed || list.scrolled || mode === 'edit';

    // the list has new rows (or is another list): once it has drawn them, is it still scrolled down?
    const { recheck } = list;
    useEffect(() => {
        const frame = requestAnimationFrame(recheck);
        return () => cancelAnimationFrame(frame);
    }, [listData, listKey, recheck]);

    // the playlist's own theme (colour or picture) takes the place of the cover's glow
    const glowSong = mosaic[0];
    const showGlow = !theme?.color && !theme?.image;

    return (
        <div className={clsx(tokens.tokens, detail.stage, styles.stage)}>
            {showGlow &&
                (glowSong ? (
                    <SailGlow
                        imageId={glowSong.imageId}
                        imageUrl={glowSong.imageUrl}
                        itemType={LibraryItem.SONG}
                    />
                ) : (
                    <SailGlow
                        imageId={playlist?.imageId}
                        imageUrl={playlist?.imageUrl}
                        itemType={LibraryItem.PLAYLIST}
                    />
                ))}
            <div className={styles.head} ref={head}>
                <SailPlaylistTop
                    compact={compact}
                    isSmartPlaylist={isSmartPlaylist}
                    mosaic={mosaic}
                    playlist={playlist}
                    playlistId={playlistId}
                />
                <SailPlaylistToolbar
                    collapsed={compact}
                    editActions={editActions}
                    isSmartPlaylist={isSmartPlaylist}
                    onToggleCollapsed={() => {
                        if (short) setBigOnShort(compact);
                        else setHidden(!compact);
                        if (compact) list.reset();
                    }}
                />
            </div>
            <div className={styles.list}>
                <ListWithSidebarContainer>
                    <ListWithSidebarContainer.SidebarPortal>
                        <Suspense fallback={<Spinner container />}>{sidebar}</Suspense>
                    </ListWithSidebarContainer.SidebarPortal>
                    <div className={styles.listInner} ref={list.ref}>
                        <Suspense fallback={<Spinner container />}>
                            <PlaylistDetailSongListContent />
                        </Suspense>
                    </div>
                </ListWithSidebarContainer>
            </div>
            {queryEditor && <div className={styles.rules}>{queryEditor}</div>}
        </div>
    );
};

interface SailPlaylistDetailProps {
    editActions?: ReactNode;
    isSmartPlaylist: boolean;
    listContext: ContextType<typeof ListContext>;
    playlistId: string;
    // the smart playlist's rules, while they're being edited
    queryEditor?: ReactNode;
    // the pinned filters panel
    sidebar: ReactNode;
}

// (0.17) A playlist in the Sail look: its cover (or a mosaic of its albums) beside the name over a soft glow,
// the playlist's actions as pills, a search-and-sort bar and the same song list as before (filters, reorder,
// smart playlist rules, album view). The older looks keep playlist-detail-song-list-route.tsx's page.
export const SailPlaylistDetail = ({
    editActions,
    isSmartPlaylist,
    listContext,
    playlistId,
    queryEditor,
    sidebar,
}: SailPlaylistDetailProps) => (
    <AnimatedPage key={`playlist-detail-songList-${playlistId}`}>
        <PlaylistThemed playlistId={playlistId}>
            <ListContext.Provider value={listContext}>
                <SailPlaylistBody
                    editActions={editActions}
                    isSmartPlaylist={isSmartPlaylist}
                    playlistId={playlistId}
                    queryEditor={queryEditor}
                    sidebar={sidebar}
                />
            </ListContext.Provider>
        </PlaylistThemed>
    </AnimatedPage>
);
