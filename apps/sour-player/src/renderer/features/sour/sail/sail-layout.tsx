import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router';

import styles from './sail-layout.module.css';

import { SailBackdrop } from '/@/renderer/features/sour/sail/backdrop/sail-backdrop';
import { SailDeck } from '/@/renderer/features/sour/sail/sail-deck';
import { SailMast } from '/@/renderer/features/sour/sail/sail-mast';
import { SailQueue } from '/@/renderer/features/sour/sail/sail-queue';
import { SailShelf } from '/@/renderer/features/sour/sail/sail-shelf';
import { toggleStage } from '/@/renderer/features/sour/stage/sour-stage';
import { FullScreenVisualizerOverlay } from '/@/renderer/layouts/default-layout/full-screen-visualizer-overlay';
import { MainContentBody } from '/@/renderer/layouts/default-layout/main-content';
import { useWindowTitle } from '/@/renderer/layouts/window-bar';
import { useFullScreenPlayerOverlayState, useFullScreenPlayerStore } from '/@/renderer/store';

// Sail (0.17), the default look on computers: no sidebar. The mast across the top (tabs, search, the
// window's buttons), the page, the deck (a floating player) and two drawers: the shelf (pins, playlists,
// friends) on the left and the queue on the right. Phones keep their own layout (MobileLayout).
const SailLayout = () => {
    // the window's title follows the song (the old window bar did this)
    useWindowTitle();

    // the full screen player is the Sour Stage here, like on phones
    const { expanded } = useFullScreenPlayerOverlayState();
    useEffect(() => {
        if (!expanded) return;
        useFullScreenPlayerStore.getState().actions.setStore({ expanded: false });
        toggleStage(true);
    }, [expanded]);

    const [shelf, setShelf] = useState(false);
    const toggleShelf = useCallback(() => setShelf((open) => !open), []);
    const closeShelf = useCallback(() => setShelf(false), []);
    // going somewhere closes the shelf
    const location = useLocation();
    useEffect(() => setShelf(false), [location.pathname]);

    return (
        <div className={styles.layout} id="sail-layout">
            <SailBackdrop />
            <SailMast onShelf={toggleShelf} shelfOpen={shelf} />
            <main className={styles.main} id="sail-main">
                <MainContentBody />
            </main>
            <SailShelf onClose={closeShelf} open={shelf} />
            <SailQueue />
            <SailDeck />
            <FullScreenVisualizerOverlay />
        </div>
    );
};

export default SailLayout;
