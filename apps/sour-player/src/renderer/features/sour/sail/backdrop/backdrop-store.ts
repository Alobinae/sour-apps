import { create } from 'zustand';

import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { idbGet, idbSet } from '/@/renderer/features/sour/utils/idb';

// (0.17) Sail's app background: what sits behind every page, the mast and the deck. Drawn with CSS only
// (sail-backdrop.tsx), picked in Sour Studio > Customize. The choice is kept with the other look settings
// (look.custom10), the picture in IndexedDB next to the Sour Stage's one.
export const SAIL_BACKDROPS = [
    { id: 'glow', label: 'Glow' },
    { id: 'playing', label: 'Now playing' },
    { id: 'tide', label: 'Tide' },
    { id: 'dots', label: 'Dots' },
    { id: 'dusk', label: 'Dusk' },
    { id: 'picture', label: 'Your picture' },
    { id: 'plain', label: 'Plain' },
] as const;

export type SailBackdropKind = (typeof SAIL_BACKDROPS)[number]['id'];

export const DEFAULT_BACKDROP: SailBackdropKind = 'glow';
// how much of the page colour lies over your picture, in percent
export const DEFAULT_BACKDROP_DIM = 75;
export const BACKDROP_DIM_MIN = 50;
export const BACKDROP_DIM_MAX = 92;

const isKind = (v: unknown): v is SailBackdropKind => SAIL_BACKDROPS.some((b) => b.id === v);

export const useSailBackdrop = (): SailBackdropKind => {
    const kind = useSourStore((s) => s.look.custom10?.backdrop);
    return isKind(kind) ? kind : DEFAULT_BACKDROP;
};

export const useSailBackdropDim = (): number => {
    const dim = useSourStore((s) => s.look.custom10?.backdropDim);
    return typeof dim === 'number' && Number.isFinite(dim)
        ? Math.min(BACKDROP_DIM_MAX, Math.max(BACKDROP_DIM_MIN, dim))
        : DEFAULT_BACKDROP_DIM;
};

export const setSailBackdrop = (changes: { backdrop?: SailBackdropKind; backdropDim?: number }) => {
    const { look, setLook } = useSourStore.getState();
    setLook({ custom10: { ...look.custom10, ...changes } });
};

// your picture: too big for localStorage, so it lives in IndexedDB and is read once at start
const PICTURE = 'sour-sail-backdrop';
const usePicture = create<{ loaded: boolean; picture: null | string }>()(() => ({
    loaded: false,
    picture: null,
}));
export const useBackdropPicture = () => usePicture((s) => s.picture);

let loading = false;
export const loadBackdropPicture = () => {
    if (loading) return;
    loading = true;
    idbGet<string>(PICTURE)
        .then((picture) => {
            // a picture chosen while this was still reading stays
            if (!usePicture.getState().loaded)
                usePicture.setState({ loaded: true, picture: picture ?? null });
        })
        .catch(() => usePicture.setState({ loaded: true }));
};

export const setBackdropPicture = async (data: null | string) => {
    await idbSet(PICTURE, data);
    usePicture.setState({ loaded: true, picture: data });
};

// a picture file as a JPEG no wider than 1920px, so it fits in the app's storage
export const pictureFromFile = (file: File) =>
    new Promise<string>((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            try {
                const scale = Math.min(1, 1920 / img.width);
                const cv = document.createElement('canvas');
                cv.width = Math.max(1, Math.round(img.width * scale));
                cv.height = Math.max(1, Math.round(img.height * scale));
                cv.getContext('2d')?.drawImage(img, 0, 0, cv.width, cv.height);
                resolve(cv.toDataURL('image/jpeg', 0.82));
            } catch (e) {
                reject(e);
            } finally {
                URL.revokeObjectURL(url);
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('not a picture'));
        };
        img.src = url;
    });
