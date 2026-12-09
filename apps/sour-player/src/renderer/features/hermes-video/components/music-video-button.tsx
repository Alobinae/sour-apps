// (0.17) Music videos moved into smaller files. These are the old names, so code that still imports them from
// here keeps working:
// - video-sync.tsx: the sync engine and the video's picture (Hermes Music's copy or YouTube's player)
// - video-player.tsx: the player (the Stage's Video mode and the small window) and its "..." menu
// - video-picker.tsx: "Wrong video?"
// - video-state.ts / video-window.tsx: the small window, AutoVideo, openMusicVideo
// - video-wall.tsx: Watch, the Home shelf, playing songs for their videos
// - video-button.tsx: the player bar's Video button
export { MusicVideoButton } from '/@/renderer/features/hermes-video/components/video-button';
export { openVideoPicker } from '/@/renderer/features/hermes-video/components/video-picker';
export { SourVideo } from '/@/renderer/features/hermes-video/components/video-player';
export {
    openMusicVideo,
    popOutVideo,
    useVideoWindow,
} from '/@/renderer/features/hermes-video/components/video-state';
export {
    useVideoFile,
    VideoBackdrop,
    VideoSurface,
} from '/@/renderer/features/hermes-video/components/video-sync';
export {
    openVideoWall,
    playAsVideos,
    playVideoEntry,
    useVideoList,
    type VideoEntry,
    VideoShelf,
    withVideos,
} from '/@/renderer/features/hermes-video/components/video-wall';
export {
    AutoVideo,
    FloatingVideo,
} from '/@/renderer/features/hermes-video/components/video-window';
export { useVideoView } from '/@/renderer/features/sour/stage/stage-look';
