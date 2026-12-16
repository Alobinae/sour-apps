import { type ReactNode } from 'react';

import styles from './video-wall.module.css';

import { Icon } from '/@/shared/components/icon/icon';

// (0.17) the Sail look's loading and empty states for Watch and "Wrong video?"

// grey cards while the list loads
export const SailGhosts = ({ count, picker }: { count: number; picker?: boolean }) => (
    <div aria-hidden className={picker ? styles.sailPickGrid : styles.sailGrid}>
        {Array.from({ length: count }, (_, i) => (
            <div className={styles.sailGhost} key={i}>
                <span className={styles.sailGhostThumb} />
                <span className={styles.sailGhostLine} />
                <span className={styles.sailGhostLine} />
            </div>
        ))}
    </div>
);

export const SailEmpty = ({
    children,
    icon = 'musicVideo',
    title,
}: {
    children?: ReactNode;
    icon?: 'musicVideo' | 'search' | 'warn';
    title: string;
}) => (
    <div className={styles.sailEmpty}>
        <span className={styles.sailEmptyIcon}>
            <Icon icon={icon} size={22} />
        </span>
        <span className={styles.sailEmptyTitle}>{title}</span>
        {children}
    </div>
);
