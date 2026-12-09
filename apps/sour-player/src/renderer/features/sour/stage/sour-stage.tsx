import { useEffect, useRef } from 'react';

import { favoritesThemeId } from '/@/renderer/features/sour/components/playlist-theme';
import { usePlayContext } from '/@/renderer/features/sour/stage/play-context';
import { restoreKaraokeVolume } from '/@/renderer/features/sour/stage/stage-lyrics';
import { StageView } from '/@/renderer/features/sour/stage/stage-shell';
import { toggleStage, useStage } from '/@/renderer/features/sour/stage/stage-store';
import { usePlayerSong, usePlayerStoreBase } from '/@/renderer/store/player.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';

// The Sour Stage: full screen now playing (lyrics, the music video or the cover). 0.17 rebuilt it in pieces:
// - stage-store.ts: open or not (useStage, useStageOpen, toggleStage)
// - stage-look.ts: its mode (Lyrics | Video | Cover) and the video behind
// - stage-shell.tsx: the Stage itself (backdrop, Escape, beat), stage-topbar.tsx, stage-modes.tsx, stage-dock.tsx
// - stage-lyrics.tsx: the lyrics (toLines, timing, karaoke, the lyrics tools)
// The names below stay here so everything that opens the Stage keeps working.
export { toLines } from '/@/renderer/features/sour/stage/stage-lyrics';
export { toggleStage, useStage, useStageOpen } from '/@/renderer/features/sour/stage/stage-store';

// dev builds only: for local tests
if (import.meta.env.DEV) (window as any).__sourStage = { toggleStage };

// which playlist a new queue came from, for the Stage's backdrop (a themed playlist's picture)
const PlayContextWatcher = () => {
    const song = usePlayerSong();
    const last = useRef<string | undefined>(undefined);
    useEffect(() => {
        const before = last.current;
        last.current = song?._uniqueId;
        if (!song) return;
        const queue = usePlayerStoreBase.getState().getQueue().items;
        if (before && queue.some((q) => q._uniqueId === before)) return; // same queue as before
        // a playlist was just started from somewhere (its card, the sidebar, a right-click...)
        if (Date.now() - usePlayContext.getState().at < 15000) return;
        const match = window.location.hash.match(/\/playlists\/([^/?#]+)/);
        // started from your Favorites page: your own Favorites theme
        const fav = /\/favorites/.test(window.location.hash) && favoritesThemeId();
        usePlayContext.setState({
            at: 0,
            playlistId: match ? decodeURIComponent(match[1]) : fav || null,
        });
    }, [song]);
    return null;
};

export const SourStage = () => {
    const open = useStage((s) => s.open);
    useEffect(() => {
        restoreKaraokeVolume(); // in case the app was closed in the middle of karaoke
    }, []);
    return (
        <>
            <PlayContextWatcher />
            {open && <StageView />}
        </>
    );
};

// (with the pixel set on: the stage drawing, as in the Sail mast's Sour menu)
export const SourStageButton = () => (
    <ActionIcon
        icon="sparkles"
        iconProps={{ pixel: 'stage', size: 'lg' }}
        onClick={(e) => {
            e.stopPropagation();
            toggleStage();
        }}
        size="sm"
        tooltip={{ label: 'Sour Stage: full screen now playing (Ctrl+Alt+V)', openDelay: 0 }}
        variant="subtle"
    />
);
