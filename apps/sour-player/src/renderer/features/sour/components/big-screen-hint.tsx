import isElectron from 'is-electron';
import { useEffect, useState } from 'react';

import styles from './big-screen-hint.module.css';

import { setAppSize } from '/@/renderer/features/sour/sail/look-picker';
import { useSettingsStoreActions, useZoomFactor } from '/@/renderer/store';

const SEEN = 'sour-big-screen-hint';

// The screen is very tall in the app's own units: a 4K or 5K monitor with the system's scaling at 100%, where
// everything is drawn tiny. (Width alone can't tell: a 34" ultrawide is just as wide and looks fine.)
const bigScreen = () => (window.screen?.height ?? 0) >= 2000;

// (0.17) Once, on such a screen, in the desktop app: offer to make Sour Player bigger. The same setting is in
// Sour Studio > Layout > App size (and Settings > Zoom).
export const BigScreenHint = () => {
    const zoom = useZoomFactor();
    const { setSettings } = useSettingsStoreActions();
    const [open, setOpen] = useState(
        () =>
            isElectron() &&
            !!window.api?.localSettings?.setZoomFactor &&
            !localStorage.getItem(SEEN) &&
            zoom === 100 &&
            bigScreen(),
    );

    // asked once: remembered as soon as it shows
    useEffect(() => {
        if (open) localStorage.setItem(SEEN, '1');
    }, [open]);

    if (!open) return null;
    const pick = (size: number) => {
        setAppSize(size, setSettings);
        setOpen(false);
    };

    return (
        <div aria-label="Big screen" className={styles.hint} role="dialog">
            <div className={styles.text}>
                <strong>Big screen?</strong>
                <span>Sour Player can draw everything bigger so it&apos;s easier to read.</span>
            </div>
            <div className={styles.buttons}>
                <button className={styles.main} onClick={() => pick(150)} type="button">
                    150%
                </button>
                <button className={styles.main} onClick={() => pick(125)} type="button">
                    125%
                </button>
                <button className={styles.plain} onClick={() => setOpen(false)} type="button">
                    Keep it
                </button>
            </div>
            <span className={styles.note}>
                Change it any time: Sour Studio &gt; Layout &gt; App size.
            </span>
        </div>
    );
};
