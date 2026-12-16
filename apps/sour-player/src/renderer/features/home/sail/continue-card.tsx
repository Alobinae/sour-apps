import { useQuery, useQueryClient } from '@tanstack/react-query';
import { generatePath, Link } from 'react-router';

import styles from './sail-home.module.css';
import tokens from './sail-tokens.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { getPlaylistSongsById } from '/@/renderer/features/player/utils';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { timeAgo } from '/@/renderer/features/sour/api/sour-api';
import { useLastPlaylist } from '/@/renderer/features/sour/store/last-playlist.store';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer } from '/@/renderer/store';
import { usePlayerSong, usePlayerStatus, usePlayerStoreBase } from '/@/renderer/store/player.store';
import { Icon } from '/@/shared/components/icon/icon';
import { toast } from '/@/shared/components/toast/toast';
import { LibraryItem } from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';

const clock = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// (0.17) Under Newly added: the last playlist you played, back where you were (the song and the spot in it).
// Hidden when nothing was played from a playlist yet, when that playlist is gone, and while it's playing.
export const ContinueCard = () => {
    const serverId = useCurrentServer()?.id || '';
    const last = useLastPlaylist(serverId);
    const queryClient = useQueryClient();
    const player = usePlayer();
    const current = usePlayerSong();
    const status = usePlayerStatus();
    const detail = useQuery({
        ...playlistsQueries.detail({ query: { id: last?.playlistId || '' }, serverId }),
        enabled: !!last && !!serverId,
        retry: false,
        staleTime: 5 * 60000,
    });
    const playlist = detail.data;
    if (!last || !serverId || detail.isError || !playlist) return null;

    // the queue still holds that playlist (it was restored at start-up, or just paused)
    const inQueue = current?._contextPlaylistId === last.playlistId;
    if (inQueue && status === PlayerStatus.PLAYING) return null;

    const go = async () => {
        if (inQueue) {
            player.mediaPlay();
            return;
        }
        try {
            const res = await getPlaylistSongsById({
                id: last.playlistId,
                queryClient,
                serverId,
            });
            const songs = res?.items ?? [];
            if (!songs.length) {
                toast.info({ message: `${playlist.name} is empty now` });
                return;
            }
            const onSong = songs.some((s) => s.id === last.songId);
            const { position, songId } = last;
            player.addToQueueByData(
                songs,
                Play.NOW,
                onSong ? songId : songs[0].id,
                last.playlistId,
                false,
                true,
                // The spot is put back only once the playlist is really in the queue. With "ask before
                // replacing the queue" on, that is after the question was answered (the jump used to land in
                // the song that was still loaded, and the playlist then started at 0:00), never after Cancel.
                () => {
                    if (!onSong || position <= 5) return;
                    window.setTimeout(() => {
                        if (usePlayerStoreBase.getState().getCurrentSong()?.id !== songId) return;
                        player.mediaSeekToTimestamp(position);
                    }, 400);
                },
            );
        } catch {
            toast.error({ message: `Couldn't open ${playlist.name}` });
        }
    };

    const to = generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, { playlistId: last.playlistId });
    const where = inQueue && current ? current.name : last.songName;
    return (
        <section aria-label="Continue where you left off" className={styles.continue}>
            <Link aria-label={`Open ${playlist.name}`} className={styles.continueCover} to={to}>
                <ItemImage
                    className={styles.coverImage}
                    containerClassName={styles.coverImage}
                    id={playlist.imageId}
                    itemType={LibraryItem.PLAYLIST}
                    serverId={serverId}
                    src={playlist.imageUrl}
                    type="itemCard"
                />
            </Link>
            <div className={styles.continueText}>
                <span className={styles.eyebrow}>Continue where you left off</span>
                <Link className={styles.continueTitle} title={playlist.name} to={to}>
                    {playlist.name}
                </Link>
                <span className={styles.sub}>
                    {where ? `You were on ${where}` : 'Pick it up again'}
                    {!inQueue && last.position > 5 ? ` · ${clock(last.position)} in` : ''}
                    {` · ${timeAgo(last.at)}`}
                </span>
            </div>
            <button className={`${tokens.pill} ${tokens.primary}`} onClick={go} type="button">
                <Icon icon="mediaPlay" size="md" />
                Continue
            </button>
        </section>
    );
};
