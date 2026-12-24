import { useQuery } from '@tanstack/react-query';
import { generatePath, Link } from 'react-router';

import styles from './sail-home.module.css';
import tokens from './sail-tokens.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem, PlaylistListSort, SortOrder } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

// (0.17) Home's right column, under the leaderboard: every playlist, the last changed first. A click opens one,
// its play button plays it. The list scrolls inside the column, so it never makes the top of Home taller.
export const HomePlaylists = () => {
    const serverId = useCurrentServer()?.id || '';
    const player = usePlayer();
    const playlists = useQuery({
        ...playlistsQueries.list({
            query: {
                sortBy: PlaylistListSort.UPDATED_AT,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: !!serverId,
        staleTime: 60000,
    });
    const items = playlists.data?.items ?? [];

    return (
        <section aria-label="Playlists" className={styles.lists}>
            <div className={styles.boardHead}>
                <h2 className={styles.boardTitle}>
                    <Icon icon="playlist" size="md" />
                    Playlists
                    {items.length > 0 && <span className={styles.listsCount}>{items.length}</span>}
                </h2>
                <Link className={tokens.pill} to={AppRoute.PLAYLISTS}>
                    See all
                </Link>
            </div>
            {playlists.isLoading && !!serverId ? (
                <div className={styles.listsNote}>Loading your playlists...</div>
            ) : !items.length ? (
                <div className={styles.listsNote}>No playlists yet.</div>
            ) : (
                <ul className={styles.listsList}>
                    {items.map((playlist) => {
                        const to = generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, {
                            playlistId: playlist.id,
                        });
                        const songs =
                            playlist.songCount == null
                                ? 'Playlist'
                                : `${playlist.songCount} song${playlist.songCount === 1 ? '' : 's'}`;
                        return (
                            <li className={styles.listRow} key={playlist.id}>
                                <Link className={styles.listLink} title={playlist.name} to={to}>
                                    <span className={styles.listCover}>
                                        <ItemImage
                                            className={styles.listCoverImage}
                                            containerClassName={styles.listCoverImage}
                                            id={playlist.imageId}
                                            itemType={LibraryItem.PLAYLIST}
                                            serverId={serverId}
                                            src={playlist.imageUrl}
                                            type="table"
                                        />
                                    </span>
                                    <span className={styles.listText}>
                                        <span className={styles.listName}>{playlist.name}</span>
                                        <span className={styles.listSub}>{songs}</span>
                                    </span>
                                </Link>
                                <button
                                    aria-label={`Play ${playlist.name}`}
                                    className={styles.listPlay}
                                    onClick={() =>
                                        player.addToQueueByFetch(
                                            serverId,
                                            [playlist.id],
                                            LibraryItem.PLAYLIST,
                                            Play.NOW,
                                        )
                                    }
                                    title={`Play ${playlist.name}`}
                                    type="button"
                                >
                                    <Icon icon="mediaPlay" size="md" />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
};
