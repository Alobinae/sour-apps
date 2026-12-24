import { uiOf } from '/@/renderer/features/sour/skins/look-kind';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';

// (0.17) Sail is the new look (look.ui = 'sail', see docs/sail.md). Home and Favorites have Sail pages; the older
// looks keep their own pages. Read through uiOf like the html.sour-sail class, so a removed look saved by an older
// version (read as the default look) gets the Sail pages and shell too, never half of each.
export const useIsSail = () => useSourStore((state) => uiOf(state.look) === 'sail');
