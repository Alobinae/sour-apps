import { useSyncExternalStore } from 'react';

// (0.17) the Sail look of the shared bits on phones (song rows): only under html.sour-sail.sour-phone
import './sail-phone.css';

import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { useMiniStore } from '/@/renderer/features/sour/store/mini.store';

// (0.17) Sail is on AND the window shows the computer layout: the mouse pieces (the Sail song table, hover
// cards, drawers). Phones (and a window narrow enough to get the phone layout) draw the same Sail pages with
// their phone pieces instead (useIsSailPhone below).
//
// The same test as useIsMobile, but read straight from the window (one shared listener) so it is right on
// the very first render: grid cards use it, and a card drawn the wrong way first would flicker on phones.
const QUERIES = ['(max-width: 768px)', '(max-height: 540px) and (pointer: coarse)'];

const lists =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? QUERIES.map((query) => window.matchMedia(query))
        : [];

const subscribe = (onChange: () => void) => {
    lists.forEach((list) => list.addEventListener('change', onChange));
    return () => lists.forEach((list) => list.removeEventListener('change', onChange));
};

const isNarrow = () => lists.some((list) => list.matches);

const isIosApp = () =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('sour-ios');

export const useIsSailDesktop = () => {
    const sail = useIsSail();
    const narrow = useSyncExternalStore(subscribe, isNarrow, () => false);
    // the mini player keeps the computer layout in a tiny window
    const mini = useMiniStore((state) => state.on);
    return sail && (!narrow || mini) && !isIosApp();
};

// (0.17) Sail on a phone: the Android app, a narrow window or the iPhone app showing the Sail look. Phones draw
// the same Sail pages as computers, with phone versions of the pieces that need a mouse (song rows instead of
// the table, cards whose play button always shows, filters in a sheet from the bottom). Right on the first render.
export const useIsSailPhone = () => {
    const sail = useIsSail();
    const desktop = useIsSailDesktop();
    return sail && !desktop;
};
