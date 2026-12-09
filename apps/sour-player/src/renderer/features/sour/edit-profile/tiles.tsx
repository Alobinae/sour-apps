import clsx from 'clsx';
import { type ReactNode } from 'react';

import styles from './edit-profile.module.css';

export interface Tile {
    id: string;
    label: string;
    preview: ReactNode;
}

// Tap-to-pick tiles: a small preview and a name each; the picked one is outlined.
export const Tiles = ({
    label,
    note,
    onPick,
    tiles,
    value,
}: {
    label: string;
    note?: ReactNode;
    onPick: (id: string) => void;
    tiles: Tile[];
    value: string;
}) => (
    <div className={styles.block}>
        <div className={styles.blockHead}>
            <span className={styles.blockTitle}>{label}</span>
            {note && <span className={styles.blockNote}>{note}</span>}
        </div>
        <div className={styles.tiles} role="group">
            {tiles.map((t) => (
                <button
                    aria-label={t.label}
                    aria-pressed={t.id === value}
                    className={clsx(styles.tile, t.id === value && styles.tileOn)}
                    key={t.id}
                    onClick={() => onPick(t.id)}
                    title={t.label}
                    type="button"
                >
                    <span className={styles.tilePreview}>{t.preview}</span>
                    <span className={styles.tileName}>{t.label}</span>
                </button>
            ))}
        </div>
    </div>
);

// a titled group of settings inside a section
export const Block = ({
    children,
    note,
    title,
}: {
    children: ReactNode;
    note?: ReactNode;
    title: string;
}) => (
    <div className={styles.block}>
        <div className={styles.blockHead}>
            <span className={styles.blockTitle}>{title}</span>
            {note && <span className={styles.blockNote}>{note}</span>}
        </div>
        {children}
    </div>
);
