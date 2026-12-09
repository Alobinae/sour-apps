import { useSourStore } from '/@/renderer/features/sour/store/sour.store';

// (0.17) Sail is the new look (look.ui = 'sail', see docs/sail.md). Home and Favorites have Sail pages; the older
// looks keep their own pages.
export const useIsSail = () => useSourStore((state) => (state.look.ui as string) === 'sail');
