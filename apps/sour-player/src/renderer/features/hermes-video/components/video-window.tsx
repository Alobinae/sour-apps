import { useEffect } from 'react';
import { createPortal } from 'react-dom';

import styles from './video.module.css';

import { SourVideo } from '/@/renderer/features/hermes-video/components/video-player';
import {
    openMusicVideo,
    useVideoWindow,
} from '/@/renderer/features/hermes-video/components/video-state';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { stageShowsVideo, useStageLook } from '/@/renderer/features/sour/stage/stage-look';
import { useStageOpen } from '/@/renderer/features/sour/stage/stage-store';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { useSongVideo } from '/@/renderer/features/sour/versions/version-video';
import { usePlayerSong } from '/@/renderer/store';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Icon } from '/@/shared/components/icon/icon';

export { openMusicVideo, useVideoWindow };

// ---------- the floating window (pop out, auto-open) ----------
export const FloatingVideo = () => {
    const { floating } = useVideoWindow();
    const song = usePlayerSong();
    const { data: video, isFetching } = useSongVideo(song);
    const sail = useIsSail();
    // a song without a video closes the window
    useEffect(() => {
        if (floating && !isFetching && !video) useVideoWindow.setState({ floating: false });
    }, [floating, isFetching, video]);
    if (!floating || !song || !video) return null;
    // a portal: inside the player bar, the v0.9 and v0.10 looks' blurred bar trapped the window in
    // the bar (a fixed box inside a blurred one is placed and clipped by it), so it never showed
    const close = () => useVideoWindow.setState({ floating: false });
    return createPortal(
        <div className={sail ? styles.floatingSail : styles.floating}>
            <SourVideo
                artist={song.artistName}
                key={video.videoId}
                title={song.name}
                variant="floating"
                video={video}
            />
            {/* (0.17) Sail: round buttons in a strip along the top that shows on hover */}
            {sail ? (
                <div className={styles.floatingStrip}>
                    <button
                        aria-label="Show in the Sour Stage"
                        className={styles.floatingButton}
                        onClick={openMusicVideo}
                        title="Show in the Sour Stage"
                        type="button"
                    >
                        <Icon icon="expand" size={16} />
                    </button>
                    <button
                        aria-label="Close"
                        className={styles.floatingButton}
                        onClick={close}
                        title="Close"
                        type="button"
                    >
                        <Icon icon="x" size={16} />
                    </button>
                </div>
            ) : (
                <div className={styles.floatingTools}>
                    <ActionIcon
                        icon="expand"
                        onClick={openMusicVideo}
                        size="xs"
                        tooltip={{ label: 'Show in the Sour Stage' }}
                        variant="subtle"
                    />
                    <ActionIcon
                        icon="x"
                        onClick={close}
                        size="xs"
                        tooltip={{ label: 'Close' }}
                        variant="subtle"
                    />
                </div>
            )}
        </div>,
        document.body,
    );
};

// opens the floating video by itself when a song with a video starts (Settings > Sour Player), unless the Stage
// is showing it already
export const AutoVideo = () => {
    const song = usePlayerSong();
    const auto = useSourStore((state) => state.look.autoVideo);
    const { data: video } = useSongVideo(song);
    useEffect(() => {
        if (auto && video && !stageShowsVideo())
            useVideoWindow.setState({ floating: true, watch: null });
    }, [auto, video]);
    // while videos are being watched, Hermes Music gets the next song's video ready as well
    const url = useHermesUrl();
    const floating = useVideoWindow((state) => state.floating);
    const stageOpen = useStageOpen();
    const watching = useStageLook((s) => s.mode === 'video' || s.behind);
    useEffect(() => {
        if (!url || !song?.id || (!floating && !(stageOpen && watching))) return;
        const next = usePlayerStoreBase.getState().getPlayerData().nextSong;
        if (!next?.name) return;
        const params = new URLSearchParams({ artist: next.artistName || '', title: next.name });
        fetch(`${url}/api/videos/lookup?${params}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((v: null | { videoId?: string }) => {
                if (v?.videoId && /^[\w-]{11}$/.test(v.videoId))
                    return fetch(`${url}/api/videos/file/status?id=${v.videoId}`);
                return undefined;
            })
            .catch(() => {});
    }, [floating, song?.id, stageOpen, url, watching]);
    return null;
};
