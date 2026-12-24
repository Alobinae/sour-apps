import { useEffect } from 'react';

import { useLastPlaylistStore } from '/@/renderer/features/sour/store/last-playlist.store';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { subscribePlayerProgress, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { PlayerStatus } from '/@/shared/types/types';

// how often the spot in the song is written down while a playlist plays
const EVERY_MS = 10000;

// (0.17) Remembers the last playlist you played (every song queued from a playlist carries its id), so Home can
// offer "Continue where you left off". Writes when the song changes, when you pause and every 10 seconds while it
// plays. Nothing to show: mounted once in SourRoot.
export const LastPlaylistWatcher = () => {
    useEffect(() => {
        let last = 0;
        // position: null = where the player is now (a new song starts at 0: the clock may still show the last one)
        const save = (force: boolean, position: null | number = null) => {
            const state = usePlayerStoreBase.getState();
            const song = state.getCurrentSong();
            const playlistId = song?._contextPlaylistId;
            if (!song || !playlistId || !song._serverId) return;
            const now = Date.now();
            if (!force && now - last < EVERY_MS) return;
            last = now;
            const at = position ?? useTimestampStoreBase.getState().timestamp ?? 0;
            useLastPlaylistStore.getState().record(song._serverId, {
                artist: song.artistName || '',
                at: now,
                imageId: song.imageId ?? null,
                playlistId,
                position: Math.max(0, Math.floor(at)),
                songId: song.id,
                songName: song.name,
            });
        };

        const stopPlayer = usePlayerStoreBase.subscribe((state, prev) => {
            const playing = state.player.status === PlayerStatus.PLAYING;
            const wasPlaying = prev.player.status === PlayerStatus.PLAYING;
            const song = state.getCurrentSong()?._uniqueId;
            const prevSong = prev.getCurrentSong()?._uniqueId;
            // a new song while playing, the moment it starts again, or the moment it's paused (a queue restored
            // at start-up doesn't count: it isn't playing)
            if (playing && song !== prevSong) save(true, 0);
            else if (playing !== wasPlaying) save(true);
        });
        const stopProgress = subscribePlayerProgress(() => {
            if (usePlayerStoreBase.getState().player.status === PlayerStatus.PLAYING) save(false);
        });
        return () => {
            stopPlayer();
            stopProgress();
        };
    }, []);
    return null;
};
