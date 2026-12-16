import { type CSSProperties } from 'react';

import styles from './style-swatch.module.css';

import { gameStyleOf } from '/@/renderer/features/sour/skins/game-styles/game-styles';

// a Game Style in miniature: its background, a panel and its accent (the Shop, Edit profile, the showcase)
export const StyleSwatch = ({ id, size = 64 }: { id: string; size?: number }) => {
    const [bg, panel, accent] = gameStyleOf(id)?.swatch ?? ['#26262e', '#3a3a46', '#8a8aa0'];
    return (
        <span
            aria-hidden
            className={styles.swatch}
            style={
                {
                    '--sw-accent': accent,
                    '--sw-bg': bg,
                    '--sw-panel': panel,
                    height: size * 0.625,
                    width: size,
                } as CSSProperties
            }
        >
            <span className={styles.panel} />
            <span className={styles.accent} />
        </span>
    );
};
