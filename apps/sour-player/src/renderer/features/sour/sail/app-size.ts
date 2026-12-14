import { useEffect, useState } from 'react';
import { shallow } from 'zustand/shallow';

import { useMiniStore } from '/@/renderer/features/sour/store/mini.store';
import { isTauri } from '/@/renderer/platform/is-desktop';
import { useSettingsStore } from '/@/renderer/store';

// (0.17) App size "Auto": the desktop app is laid out for a 1920 x 1080 screen and drawn bigger or smaller
// to fit the screen it is on, so a 1440p, ultrawide or 4K monitor looks like a 1080p one (only sharper)
// and a small laptop screen gets everything a bit smaller. "Screen" means the screen in Windows' own
// units (after Windows' display scaling), so a 4K screen already set to 150% in Windows counts as 2560 wide.
export const AUTO_BASE = { h: 1080, w: 1920 };
export const AUTO_MIN = 90;
export const AUTO_MAX = 250;

export const autoZoomFor = (w: number, h: number) => {
    if (!w || !h) return 100;
    const fit = Math.min(w / AUTO_BASE.w, h / AUTO_BASE.h);
    // steps of 5% so moving between near-identical screens doesn't redraw for nothing
    return Math.min(AUTO_MAX, Math.max(AUTO_MIN, Math.round(fit * 20) * 5));
};

type ScreenSize = { h: number; w: number };

const readScreen = async (): Promise<ScreenSize> => {
    if (isTauri()) {
        // the monitor the window is on (zoom never changes these numbers)
        try {
            const { currentMonitor } = await import('@tauri-apps/api/window');
            const monitor = await currentMonitor();
            if (monitor?.size.width && monitor.scaleFactor) {
                return {
                    h: Math.round(monitor.size.height / monitor.scaleFactor),
                    w: Math.round(monitor.size.width / monitor.scaleFactor),
                };
            }
        } catch {
            // fall through to the page's own idea of the screen
        }
    }
    return { h: window.screen.height, w: window.screen.width };
};

// the screen the window is on, re-checked when the window moves to another monitor
export const useScreenSize = (): ScreenSize => {
    const [size, setSize] = useState<ScreenSize>(() => ({
        h: window.screen.height,
        w: window.screen.width,
    }));

    useEffect(() => {
        let alive = true;
        const check = () => {
            void readScreen().then((next) => {
                if (!alive) return;
                setSize((old) => (old.w === next.w && old.h === next.h ? old : next));
            });
        };
        check();
        window.addEventListener('resize', check);
        window.addEventListener('focus', check);
        // dragging the window to another monitor of the same scaling fires no event (only the desktop app
        // reads the monitor; elsewhere resize is enough). Not while the window is hidden
        const timer = isTauri()
            ? window.setInterval(() => {
                  if (!document.hidden) check();
              }, 3000)
            : undefined;
        return () => {
            alive = false;
            window.removeEventListener('resize', check);
            window.removeEventListener('focus', check);
            window.clearInterval(timer);
        };
    }, []);

    return size;
};

// Auto is on until someone picks a size. Before 0.17 there was no Auto, and 100% was the untouched default,
// so a saved 100% means "never picked one" and gets Auto too; any other saved size is kept.
export const useAppZoom = () => {
    const { zoomAuto, zoomFactor } = useSettingsStore(
        (state) => ({ zoomAuto: state.general.zoomAuto, zoomFactor: state.general.zoomFactor }),
        shallow,
    );
    const screen = useScreenSize();
    // the mini player's window has a fixed size made for 100%
    const mini = useMiniStore((state) => state.on);
    const auto = zoomAuto ?? zoomFactor === 100;
    const autoZoom = autoZoomFor(screen.w, screen.h);
    return { auto, autoZoom, zoom: auto ? (mini ? 100 : autoZoom) : zoomFactor };
};
