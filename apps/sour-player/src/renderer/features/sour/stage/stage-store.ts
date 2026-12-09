import { create } from 'zustand';

// Is the Sour Stage open? (0.17: its own little file, so the video window and the Stage's parts can use it
// without importing the whole Stage)
export const useStage = create<{ open: boolean }>(() => ({ open: false }));

export const useStageOpen = () => useStage((s) => s.open);

export const toggleStage = (open = !useStage.getState().open) => {
    useStage.setState({ open });
    document.documentElement.classList.toggle('sour-stage-open', open);
};
