import {
    openMusicVideo,
    useVideoWindow,
} from '/@/renderer/features/hermes-video/components/video-state';
import { useSongVideo } from '/@/renderer/features/sour/versions/version-video';
import { usePlayerSong } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';

// The player bar's Video button: only when Hermes Music has a video for the song
export const MusicVideoButton = () => {
    const song = usePlayerSong();
    const { data: video } = useSongVideo(song);
    if (!song || !video) return null;
    return (
        <ActionIcon
            icon="musicVideo"
            iconProps={{ size: 'lg' }}
            onClick={(e) => {
                e.stopPropagation();
                openMusicVideo();
            }}
            onContextMenu={(e) => {
                e.preventDefault();
                useVideoWindow.setState({ floating: true, watch: null });
            }}
            size="sm"
            tooltip={{ label: 'Video (right-click: small window)', openDelay: 0 }}
            variant="subtle"
        />
    );
};
