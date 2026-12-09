import { create } from 'zustand';

import { setStageMode } from '/@/renderer/features/sour/stage/stage-look';
import { toggleStage } from '/@/renderer/features/sour/stage/stage-store';

// the small video window in the corner (pop out, auto-open)
export const useVideoWindow = create<{
    floating: boolean;
    watch: null | { title: string; videoId: string };
}>(() => ({ floating: false, watch: null }));

// opens the Sour Stage showing the song's video (the player bar's Video button, watch parties, the small
// window's expand button)
export const openMusicVideo = () => {
    setStageMode('video');
    useVideoWindow.setState({ floating: false, watch: null });
    toggleStage(true);
};

// the Stage's video moves into the small window, and the Stage gets out of the way (it shows the video again,
// and the window closes, the next time it opens)
export const popOutVideo = () => {
    useVideoWindow.setState({ floating: true, watch: null });
    toggleStage(false);
};
