import { useQuery } from '@tanstack/react-query';
import { generatePath, Link } from 'react-router';

import styles from './sail-home.module.css';
import tokens from './sail-tokens.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import {
    AlbumListSort,
    LibraryItem,
    PlaylistListSort,
    ServerType,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

const SHELF = 20;

interface Card {
    id: string;
    imageId: null | string;
    imageUrl: null | string;
    itemType: LibraryItem;
    play: () => void;
    sub: string;
    title: string;
    to: string;
}

const CoverCard = ({ card, serverId }: { card: Card; serverId: string }) => (
    <div className={styles.card}>
        <div className={styles.coverWrap}>
            <Link aria-label={`Open ${card.title}`} className={styles.cover} to={card.to}>
                <ItemImage
                    className={styles.coverImage}
                    containerClassName={styles.coverImage}
                    id={card.imageId}
                    itemType={card.itemType}
                    serverId={serverId}
                    src={card.imageUrl}
                    type="itemCard"
                />
            </Link>
            <button
                aria-label={`Play ${card.title}`}
                className={styles.play}
                onClick={card.play}
                title={`Play ${card.title}`}
                type="button"
            >
                <Icon icon="mediaPlay" size="lg" />
            </button>
        </div>
        <div className={styles.text}>
            <Link className={styles.title} title={card.title} to={card.to}>
                {card.title}
            </Link>
            <span className={styles.sub}>{card.sub}</span>
        </div>
    </div>
);

const Shelf = ({
    action,
    cards,
    loading,
    serverId,
    title,
}: {
    action?: React.ReactNode;
    cards: Card[];
    loading: boolean;
    serverId: string;
    title: string;
}) => {
    if (!loading && !cards.length) return null;
    return (
        <section aria-label={title}>
            <div className={tokens.sectionHead}>
                <h2 className={tokens.sectionTitle}>{title}</h2>
                {action}
            </div>
            <div className={styles.shelf}>
                {loading
                    ? Array.from({ length: 6 }, (_, i) => (
                          <div aria-hidden className={styles.placeholder} key={i} />
                      ))
                    : cards.map((card) => (
                          <CoverCard card={card} key={card.id} serverId={serverId} />
                      ))}
            </div>
        </section>
    );
};

// albums in one order (Explore = random, Recently played); Jellyfin keeps recently played songs, as before
export const AlbumShelf = ({
    kind,
    title,
}: {
    kind: 'random' | 'recentlyPlayed';
    title: string;
}) => {
    const server = useCurrentServer();
    const serverId = server?.id || '';
    const player = usePlayer();
    const songsInstead = kind === 'recentlyPlayed' && server?.type === ServerType.JELLYFIN;
    const albums = useQuery({
        ...albumQueries.list({
            query: {
                limit: SHELF,
                sortBy: kind === 'random' ? AlbumListSort.RANDOM : AlbumListSort.RECENTLY_PLAYED,
                sortOrder: kind === 'random' ? SortOrder.ASC : SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: !!serverId && !songsInstead,
        staleTime: kind === 'random' ? Infinity : 60000,
    });
    const songs = useQuery({
        ...songsQueries.list({
            query: {
                limit: SHELF,
                sortBy: SongListSort.RECENTLY_PLAYED,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: !!serverId && songsInstead,
        staleTime: 60000,
    });
    const cards: Card[] = songsInstead
        ? (songs.data?.items ?? []).map((song) => ({
              id: song.id,
              imageId: song.imageId,
              imageUrl: song.imageUrl,
              itemType: LibraryItem.SONG,
              play: () => player.addToQueueByData([song], Play.NOW, song.id),
              sub: song.artistName,
              title: song.name,
              to: song.albumId
                  ? generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: song.albumId })
                  : '#',
          }))
        : (albums.data?.items ?? []).map((album) => ({
              id: album.id,
              imageId: album.imageId,
              imageUrl: album.imageUrl,
              itemType: LibraryItem.ALBUM,
              play: () =>
                  player.addToQueueByFetch(serverId, [album.id], LibraryItem.ALBUM, Play.NOW),
              sub: album.albumArtistName,
              title: album.name,
              to: generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: album.id }),
          }));
    const query = songsInstead ? songs : albums;
    return (
        <Shelf
            action={
                kind === 'random' ? (
                    <button
                        className={tokens.pill}
                        disabled={query.isFetching}
                        onClick={() => query.refetch()}
                        type="button"
                    >
                        <Icon icon="refresh" size="sm" />
                        Shuffle
                    </button>
                ) : undefined
            }
            cards={cards}
            loading={!!serverId && query.isLoading}
            serverId={serverId}
            title={title}
        />
    );
};

// your playlists, the most recently changed first
export const PlaylistShelf = ({ title }: { title: string }) => {
    const serverId = useCurrentServer()?.id || '';
    const player = usePlayer();
    const playlists = useQuery({
        ...playlistsQueries.list({
            query: {
                limit: SHELF,
                sortBy: PlaylistListSort.UPDATED_AT,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: !!serverId,
        staleTime: 60000,
    });
    const cards: Card[] = (playlists.data?.items ?? []).map((playlist) => ({
        id: playlist.id,
        imageId: playlist.imageId,
        imageUrl: playlist.imageUrl,
        itemType: LibraryItem.PLAYLIST,
        play: () =>
            player.addToQueueByFetch(serverId, [playlist.id], LibraryItem.PLAYLIST, Play.NOW),
        sub:
            playlist.songCount == null
                ? 'Playlist'
                : `${playlist.songCount} song${playlist.songCount === 1 ? '' : 's'}`,
        title: playlist.name,
        to: generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, { playlistId: playlist.id }),
    }));
    return (
        <Shelf
            action={
                <Link className={tokens.pill} to={AppRoute.PLAYLISTS}>
                    See all
                </Link>
            }
            cards={cards}
            loading={!!serverId && playlists.isLoading}
            serverId={serverId}
            title={title}
        />
    );
};
