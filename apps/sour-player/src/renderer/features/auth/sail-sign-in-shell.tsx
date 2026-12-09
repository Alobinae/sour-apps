import clsx from 'clsx';
import isElectron from 'is-electron';
import { Suspense } from 'react';
import { Outlet } from 'react-router';

import styles from '/@/renderer/features/auth/auth-sail.module.css';
import { MacButtons, WindowButtons } from '/@/renderer/features/sour/sail/sail-mast';
import { useWindowTitle } from '/@/renderer/layouts/window-bar';
import { useWindowSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Platform } from '/@/shared/types/types';

// Tauri reads this attribute, Electron the CSS (-webkit-app-region): both make the strip move the window
const DRAG = { 'data-tauri-drag-region': true } as const;

// which window buttons the desktop app draws, like the mast (none with the system's frame, "Native", or in a
// browser). The phone layout (a small window) keeps a row for them only with the Windows or macOS style.
const useStripButtons = (phone: boolean): 'mac' | 'windows' | null => {
    const { windowBarStyle } = useWindowSettings();
    if (!isElectron()) return null;
    if (windowBarStyle === Platform.MACOS) return 'mac';
    if (windowBarStyle === Platform.WINDOWS) return 'windows';
    if (windowBarStyle === Platform.WEB && !phone) return 'windows';
    return null;
};

// A strip across the top of the sign-in screens: it moves the window and holds its buttons (desktop app only)
export const SailSignInStrip = ({ phone = false }: { phone?: boolean }) => {
    const buttons = useStripButtons(phone);
    if (!buttons) return null;
    return (
        <header className={clsx(styles.signinStrip, phone && styles.phoneStrip)} {...DRAG}>
            {buttons === 'mac' ? (
                <MacButtons />
            ) : (
                <span className={styles.signinWindow}>
                    <WindowButtons />
                </span>
            )}
        </header>
    );
};

// (0.17) Sail's shell for the sign-in screens on computers (the routes under <ResponsiveLayout shell>): the Sail
// background, the strip and the page. No window bar and no player: there's nothing to play yet. Phones keep
// MobileLayout, which is already Sail's there.
const SailSignInShell = () => {
    // the window's title (the old window bar set it)
    useWindowTitle();
    const strip = useStripButtons(false) !== null;

    return (
        <div
            className={clsx(styles.tokens, styles.signinShell, strip && styles.withStrip)}
            id="sail-sign-in"
        >
            <SailSignInStrip />
            <div className={styles.signinPage}>
                <Suspense fallback={<Spinner container />}>
                    <Outlet />
                </Suspense>
            </div>
        </div>
    );
};

export default SailSignInShell;
