import clsx from 'clsx';
import isElectron from 'is-electron';
import { AnimatePresence } from 'motion/react';
import { lazy, Suspense, useEffect } from 'react';
import { Outlet } from 'react-router';

import styles from './mobile-layout.module.css';

import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { FullScreenVisualizer } from '/@/renderer/features/player/components/full-screen-visualizer';
import { SourRoot } from '/@/renderer/features/sour/components/sour-root';
import { isIosApp } from '/@/renderer/features/sour/mobile/android';
import { MobileNav } from '/@/renderer/features/sour/mobile/mobile-nav';
import { isWebApp } from '/@/renderer/features/sour/mobile/offline';
import {
    PhoneRootTitle,
    PhoneShell,
    PhoneTopBar,
} from '/@/renderer/features/sour/mobile/phone-shell';
import { setNowPlaying } from '/@/renderer/features/sour/mobile/phone-store';
import { WebOffline } from '/@/renderer/features/sour/mobile/web-offline';
import { SailBackdrop } from '/@/renderer/features/sour/sail/backdrop/sail-backdrop';
import { toggleStage } from '/@/renderer/features/sour/stage/sour-stage';
import { PlayerBar } from '/@/renderer/layouts/default-layout/player-bar';
import { SailPhoneSpace } from '/@/renderer/layouts/mobile-layout/sail-phone-space';
import { WindowBar } from '/@/renderer/layouts/window-bar';
import {
    useFullScreenPlayerOverlayState,
    useFullScreenPlayerStore,
    useWindowBarStyle,
} from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Platform } from '/@/shared/types/types';

// (0.17) Sail's Now Playing (only loaded when Sail shows on a phone)
const SailNowPlaying = lazy(() =>
    import('/@/renderer/features/player/components/mobile-fullscreen-player-sail').then((m) => ({
        default: m.MobileFullscreenPlayerSail,
    })),
);

// (0.17) Sail's sign-in screens in a small desktop window: a strip with the window's buttons
const SailSignInStrip = lazy(() =>
    import('/@/renderer/features/auth/sail-sign-in-shell').then((m) => ({
        default: m.SailSignInStrip,
    })),
);

interface MobileLayoutProps {
    shell?: boolean;
}

// Phones: the page, the mini player and the tab bar (Home, Favorites, Request, Friends, Sour). Inner
// pages get a back bar; Now Playing is the Sour Stage. (0.17) In Sail the tab bar and the mini player float
// over the page, and Now Playing is Sail's own screen (the Stage opens from it).
export const MobileLayout = ({ shell }: MobileLayoutProps) => {
    const {
        expanded: isFullScreenPlayerExpanded,
        visualizerExpanded: isFullScreenVisualizerExpanded,
    } = useFullScreenPlayerOverlayState();
    const windowBarStyle = useWindowBarStyle();
    const sail = useIsSail();
    // the full screen player on phones is the Sour Stage (Sail: its own Now Playing)
    useEffect(() => {
        if (!isFullScreenPlayerExpanded) return;
        useFullScreenPlayerStore.getState().actions.setStore({ expanded: false });
        if (sail) setNowPlaying(true);
        else toggleStage(true);
    }, [isFullScreenPlayerExpanded, sail]);
    // another look: Sail's Now Playing doesn't stay open behind it
    useEffect(() => {
        if (!sail) setNowPlaying(false);
    }, [sail]);

    return (
        <>
            <PhoneShell />
            <div
                className={clsx(styles.layout, {
                    [styles.macos]: windowBarStyle === Platform.MACOS,
                    [styles.noNav]: sail && shell,
                    [styles.sail]: sail,
                    [styles.windows]: windowBarStyle === Platform.WINDOWS,
                })}
                id="mobile-layout"
            >
                {/* (0.17) Sail's app background, behind the page and the floating bars */}
                {sail && <SailBackdrop phone />}
                {!shell && <WindowBar />}
                {shell && sail && isElectron() && (
                    <Suspense fallback={null}>
                        <SailSignInStrip phone />
                    </Suspense>
                )}
                {!shell && <PhoneTopBar />}
                <main className={styles.mainContent}>
                    {sail && !shell && <PhoneRootTitle />}
                    <Suspense fallback={<Spinner container />}>
                        <Outlet />
                    </Suspense>
                </main>
                <PlayerBar />
                {!shell && <MobileNav />}
            </div>
            {sail && (
                <>
                    <SailPhoneSpace shell={!!shell} />
                    <Suspense fallback={null}>
                        <SailNowPlaying />
                    </Suspense>
                </>
            )}
            {/* the Sour Stage, holiday skins, social pop-ups... (same as on computers) */}
            <SourRoot />
            {(isWebApp() || isIosApp()) && <WebOffline />}
            <AnimatePresence initial={false}>
                {isFullScreenVisualizerExpanded && (
                    <div className={styles.fullScreenPlayerOverlay}>
                        <FullScreenVisualizer />
                    </div>
                )}
            </AnimatePresence>
            <ContextMenuController.Root />
        </>
    );
};
