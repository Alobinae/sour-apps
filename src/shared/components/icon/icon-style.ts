import { useSyncExternalStore } from 'react';

// Which drawing set <Icon> uses. 'line' = the thin line icons (Lucide), 'pixel' = Sour's own
// pixel icon set (src/shared/components/icon/pixel). The renderer sets it from the look.
export type IconStyle = 'line' | 'pixel';

let current: IconStyle = 'line';
const listeners = new Set<() => void>();

export function setIconStyle(style: IconStyle) {
    if (style === current) return;
    current = style;
    listeners.forEach((listener) => listener());
}

export function getIconStyle(): IconStyle {
    return current;
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function useIconStyle(): IconStyle {
    return useSyncExternalStore(subscribe, getIconStyle, getIconStyle);
}
