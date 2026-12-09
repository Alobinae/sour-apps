import clsx from 'clsx';
import isElectron from 'is-electron';
import { lazy, Suspense } from 'react';

import styles from './default-layout.module.css';

import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { SourRoot } from '/@/renderer/features/sour/components/sour-root';
import { useUi } from '/@/renderer/features/sour/store/sour.store';
import { MainContent } from '/@/renderer/layouts/default-layout/main-content';
import { PlayerBar } from '/@/renderer/layouts/default-layout/player-bar';
import { WindowBar } from '/@/renderer/layouts/window-bar';
import { useSettingsStore, useWindowBarStyle } from '/@/renderer/store/settings.store';
import { Platform, PlayerType } from '/@/shared/types/types';

if (!isElectron()) {
    useSettingsStore.getState().actions.setSettings({
        playback: {
            type: PlayerType.WEB,
        },
    });
}

// (0.17) Sail, the default look, has a shell of its own: a top bar, a floating player and drawers
const SailLayout = lazy(() => import('/@/renderer/features/sour/sail/sail-layout'));
// and so do its sign-in screens (shell): the Sail background and a strip with the window's buttons
const SailSignInShell = lazy(() => import('/@/renderer/features/auth/sail-sign-in-shell'));

interface DefaultLayoutProps {
    shell?: boolean;
}

export const DefaultLayout = ({ shell }: DefaultLayoutProps) => {
    const windowBarStyle = useWindowBarStyle();
    const sail = useUi() === 'sail';

    return (
        <>
            {sail ? (
                <Suspense fallback={null}>{shell ? <SailSignInShell /> : <SailLayout />}</Suspense>
            ) : (
                <div
                    className={clsx(styles.layout, {
                        [styles.macos]: windowBarStyle === Platform.MACOS,
                        [styles.windows]: windowBarStyle === Platform.WINDOWS,
                    })}
                    id="default-layout"
                >
                    <WindowBar />
                    <MainContent shell={shell} />
                    <PlayerBar />
                </div>
            )}
            <ContextMenuController.Root />
            <SourRoot />
        </>
    );
};
