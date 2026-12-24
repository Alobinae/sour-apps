import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import { useStage } from '/@/renderer/features/sour/stage/stage-store';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';

// Sour Player 0.17: the Sour Stage has three modes.
// - Lyrics: a small cover and the song on the side, the words big
// - Video: the song's music video, as big as the Stage
// - Cover: the cover card (flip it for the song's details) over a big visualizer
// They replace the old Cover / Video / Behind switch and Sour Studio's "Sour Stage layout". The music video can
// still play behind the Lyrics and Cover modes (Look > Video behind).
export type StageMode = 'cover' | 'lyrics' | 'video';

export const STAGE_MODES: { id: StageMode; label: string }[] = [
    { id: 'lyrics', label: 'Lyrics' },
    { id: 'video', label: 'Video' },
    { id: 'cover', label: 'Cover' },
];

interface StageLook {
    // the music video plays behind the Lyrics and Cover modes
    behind: boolean;
    // ...blurred (or sharp)
    blur: boolean;
    mode: StageMode;
}

// The first start on 0.17 keeps what was picked before: "Cover only" in Sour Studio stays the cover, "Cover and
// lyrics" and "Lyrics only" become the Lyrics mode (it has a small cover of its own)
const fromOldLayout = (): StageMode => {
    try {
        return useSourStore.getState().look.custom10?.stageLayout === 'cover' ? 'cover' : 'lyrics';
    } catch {
        return 'lyrics';
    }
};

export const useStageLook = create<StageLook>()(
    persist((): StageLook => ({ behind: false, blur: true, mode: fromOldLayout() }), {
        name: 'sour-stage-look',
        version: 1,
    }),
);

export const setStageMode = (mode: StageMode) => useStageLook.setState({ mode });

// Soul visualizer (admins): you steer the SOUL with the arrow keys / WASD (for this time only)
export const useSoulPlay = create<{ on: boolean }>(() => ({ on: false }));

// the Stage is showing a music video right now (in Video mode, or behind): the small video window stays shut
export const stageShowsVideo = () => {
    const { behind, mode } = useStageLook.getState();
    return useStage.getState().open && (mode === 'video' || behind);
};

// ---------- the old names (0.16 code and anything not moved over yet) ----------
// useVideoView was { view: 'cover' | 'video' | 'behind', blur } and lived in music-video-button.tsx. It reads and
// writes the Stage's look now: 'video' is the Video mode, 'behind' the video behind the lyrics.
export interface VideoViewState {
    blur: boolean;
    view: 'behind' | 'cover' | 'video';
}

const asView = (s: StageLook): VideoViewState => ({
    blur: s.blur,
    view: s.mode === 'video' ? 'video' : s.behind ? 'behind' : 'cover',
});

const fromView = (changes: Partial<VideoViewState>): Partial<StageLook> => {
    const out: Partial<StageLook> = {};
    if (changes.blur !== undefined) out.blur = changes.blur;
    if (changes.view === 'video') out.mode = 'video';
    if (changes.view === 'behind' || changes.view === 'cover') {
        out.behind = changes.view === 'behind';
        if (useStageLook.getState().mode === 'video') out.mode = 'lyrics';
    }
    return out;
};

function useVideoViewState<T>(selector: (state: VideoViewState) => T): T {
    return useStageLook((s) => selector(asView(s)));
}

export const useVideoView = Object.assign(useVideoViewState, {
    getState: () => asView(useStageLook.getState()),
    setState: (changes: Partial<VideoViewState>) => useStageLook.setState(fromView(changes)),
});
