import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { useMemo } from 'react';
import { generatePath, Link } from 'react-router';

import styles from './sail-album-detail.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useDragDrop } from '/@/renderer/hooks/use-drag-drop';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServerId } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Album, AlbumListSort, LibraryItem, SortOrder } from '/@/shared/types/domain-types';
import { DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';
import { Play } from '/@/shared/types/types';

const SHELF = 24;

// one album on the shelf: opens on click, plays from the round button, right-click for its menu, and it can
// be dragged onto the queue or a playlist like the album cards elsewhere
const ShelfCard = ({ album, serverId }: { album: Album; serverId: string }) => {
    const player = usePlayer();
    const to = generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: album.id });
    const drag = useMemo(
        () => ({
            getId: () => [album.id],
            getItem: () => [album],
            itemType: LibraryItem.ALBUM,
            operation: [DragOperation.ADD],
            target: DragTarget.ALBUM,
        }),
        [album],
    );
    const { isDragging, ref } = useDragDrop<HTMLDivElement>({ drag, isEnabled: true });
    const year = album.releaseYear || album.originalYear;

    return (
        <div
            className={clsx(styles.card, isDragging && styles.dragging)}
            onContextMenu={(event) => {
                event.preventDefault();
                ContextMenuController.call({
                    cmd: { items: [album], type: LibraryItem.ALBUM },
                    event,
                });
            }}
            ref={ref}
        >
            <div className={styles.cardArt}>
                <Link
                    aria-label={`Open ${album.name}`}
                    className={styles.cardCover}
                    draggable={false}
                    to={to}
                >
                    <ItemImage
                        alt=""
                        className={styles.cardImage}
                        containerClassName={styles.cardImage}
                        draggable={false}
                        explicitStatus={album.explicitStatus}
                        id={album.imageId}
                        itemType={LibraryItem.ALBUM}
                        serverId={serverId}
                        src={album.imageUrl}
                        type="itemCard"
                    />
                </Link>
                <button
                    aria-label={`Play ${album.name}`}
                    className={styles.cardPlay}
                    onClick={() =>
                        player.addToQueueByFetch(serverId, [album.id], LibraryItem.ALBUM, Play.NOW)
                    }
                    title={`Play ${album.name}`}
                    type="button"
                >
                    <Icon icon="mediaPlay" size="lg" />
                </button>
            </div>
            <div className={styles.cardText}>
                <Link className={styles.cardTitle} draggable={false} title={album.name} to={to}>
                    {album.name}
                </Link>
                <span className={styles.cardSub}>{year || album.albumArtistName}</span>
            </div>
        </div>
    );
};

// "More by <artist>": the artist's other albums, newest first, in a row like Home's shelves
export const MoreByArtist = ({ album }: { album: Album }) => {
    const serverId = useCurrentServerId();
    const artist = album.albumArtists?.[0];
    const list = useQuery({
        ...albumQueries.list({
            query: {
                artistIds: artist?.id ? [artist.id] : undefined,
                limit: SHELF,
                sortBy: AlbumListSort.YEAR,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: !!serverId && !!artist?.id,
        staleTime: 60000,
    });

    if (!artist?.id) return null;
    const others = (list.data?.items ?? []).filter((item) => item.id !== album.id);
    if (!list.isLoading && others.length === 0) return null;

    return (
        <section aria-label={`More by ${artist.name}`}>
            <div className={tokens.sectionHead}>
                <h2 className={tokens.sectionTitle}>More by {artist.name}</h2>
                <Link
                    className={tokens.pill}
                    to={generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                        albumArtistId: artist.id,
                    })}
                >
                    See all
                </Link>
            </div>
            <div className={styles.shelf}>
                {list.isLoading
                    ? Array.from({ length: 6 }, (_, i) => (
                          <div aria-hidden className={styles.cardPlaceholder} key={i} />
                      ))
                    : others.map((item) => (
                          <ShelfCard album={item} key={item.id} serverId={serverId} />
                      ))}
            </div>
        </section>
    );
};
