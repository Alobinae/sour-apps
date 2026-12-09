import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';

// (0.17) Sail tables (docs/sail.md, "Song row"): on a computer every song list (album, playlist, Library >
// Songs, artist songs, search, folders, the queue drawer) draws Sail rows instead of Feishin's grid. The look
// itself is src/shared/styles/sail/tables.css; this file holds what the virtualizer and the table settings
// need to know, so the rows it measures are the rows the CSS draws.

// row heights for the table settings' Compact / Default / Large; Default is the 56px Sail song row
export const SAIL_ROW_HEIGHT = { compact: 48, default: 56, large: 72 } as const;

// the column header: one quiet line of small muted labels, no bar
export const SAIL_HEADER_HEIGHT = 36;

// where a table's sticky column header sits once the table's own header scrolls away (album pages): under
// the mast and the page's scrolled header strip (65px, page-header.module.css). --sail-mast-h comes from the
// Sail layout; a Sail page with a different strip can set --sail-page-header-h. The number is for the
// "has the table's header scrolled away" check, which can't read CSS.
export const SAIL_STICKY_HEADER_TOP = 56 + 65;
export const SAIL_STICKY_HEADER_TOP_CSS =
    'calc(var(--sail-mast-h, 56px) + var(--sail-page-header-h, 65px))';

// table settings Sail has no use for: its rows have no zebra stripes and no grid lines
export const SAIL_HIDDEN_TABLE_OPTIONS = new Set([
    'enableAlternateRowColors',
    'enableHorizontalBorders',
    'enableVerticalBorders',
]);

// the iPhone look (html.sour-ios) is switched on once, when the app starts
const isIosLook = () =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('sour-ios');

// Sail on a computer. Phones and the iPhone app keep their own tables, exactly like the CSS
// (html.sour-sail:not(.sour-phone, .sour-ios)).
export const useIsSailTable = () => {
    const sail = useIsSail();
    const phone = useIsMobile();
    return sail && !phone && !isIosLook();
};
