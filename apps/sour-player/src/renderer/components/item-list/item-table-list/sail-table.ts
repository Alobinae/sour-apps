import { RefObject, useEffect, useState } from 'react';

import { useIsSailDesktop } from '/@/renderer/features/shared/sail/use-sail-desktop';

// (0.17) Sail tables (docs/sail.md, "Song row"): on a computer every song list (album, playlist, Library >
// Songs, artist songs, search, folders, the queue drawer) draws Sail rows instead of Feishin's grid. The look
// itself is src/shared/styles/sail/tables.css; this file holds what the virtualizer and the table settings
// need to know, so the rows it measures are the rows the CSS draws.

// Every row is a strip of its own with a gap to the next one. The gap is drawn inside the row's slot (a clear
// 3px edge above and below each cell, tables.css), so the slot the virtualizer gets is the strip plus the gap.
export const SAIL_ROW_GAP = 6;

// the strips for the table settings' Compact / Default / Large; Default is the 56px Sail song row
export const SAIL_STRIP_HEIGHT = { compact: 44, default: 56, large: 72 } as const;

// row slots (strip + gap): what the table is given as rowHeight
export const SAIL_ROW_HEIGHT = {
    compact: SAIL_STRIP_HEIGHT.compact + SAIL_ROW_GAP,
    default: SAIL_STRIP_HEIGHT.default + SAIL_ROW_GAP,
    large: SAIL_STRIP_HEIGHT.large + SAIL_ROW_GAP,
} as const;

// the column header: one quiet line of small muted labels, no bar
export const SAIL_HEADER_HEIGHT = 36;

// table settings Sail has no use for: its rows have no zebra stripes and no grid lines
export const SAIL_HIDDEN_TABLE_OPTIONS = new Set([
    'enableAlternateRowColors',
    'enableHorizontalBorders',
    'enableVerticalBorders',
]);

// Sail on a computer. Phones and the iPhone app keep their own tables, exactly like the CSS
// (html.sour-sail:not(.sour-phone, .sour-ios)); right on the first render.
export const useIsSailTable = useIsSailDesktop;

// the mast's height, for the first render (sail-layout.module.css sets the real one as --sail-mast-h)
const SAIL_MAST_H = 56;

// Where a table's sticky column header and disc rows sit once the table's own ones scroll away (the Sail
// album page, the one table with them): right under the mast, Sail pages have no header strip below it.
// It's the layout's --sail-mast-h, read from the table once it's on screen, and the table uses this one number
// both to place the copies and to decide when they show (the "scrolled away" check can't read CSS), so the
// two can't drift apart. null when the table isn't Sail on a computer (the older looks keep their numbers).
export const useSailStickyTop = (ref: RefObject<HTMLElement | null>): null | number => {
    const sail = useIsSailTable();
    const [mast, setMast] = useState(SAIL_MAST_H);

    useEffect(() => {
        if (!sail || !ref.current) return;
        const value = parseFloat(getComputedStyle(ref.current).getPropertyValue('--sail-mast-h'));
        setMast(value > 0 ? value : SAIL_MAST_H);
    }, [ref, sail]);

    return sail ? mast : null;
};
