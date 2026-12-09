import { AnimatePresence, motion } from 'motion/react';
import { useRef, useState } from 'react';

import styles from './sail-queue.module.css';

import { ItemListHandle } from '/@/renderer/components/item-list/types';
import { PlayQueue } from '/@/renderer/features/now-playing/components/play-queue';
import { PlayQueueListControls } from '/@/renderer/features/now-playing/components/play-queue-list-controls';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { useAppStoreActions, usePlayerData, useSidebarRightExpanded } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { ItemListKey } from '/@/shared/types/types';

// The queue: a drawer on the right, over the page. The deck's queue button (or its shortcut) opens and
// closes it, and it stays open while you browse (the old right sidebar's switch, sidebar.rightExpanded).
export const SailQueue = () => {
    const open = useSidebarRightExpanded();
    const calm = useSourStore((s) => !!s.look.reducedMotion || !!s.look.simple);
    return (
        <AnimatePresence>
            {open && (
                <motion.aside
                    animate={{ opacity: 1, x: 0 }}
                    aria-label="Queue"
                    className={styles.queue}
                    exit={{ opacity: 0, x: calm ? 0 : 24 }}
                    id="sail-queue"
                    initial={{ opacity: 0, x: calm ? 0 : 24 }}
                    key="sail-queue"
                    transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
                >
                    <QueueBody />
                </motion.aside>
            )}
        </AnimatePresence>
    );
};

const QueueBody = () => {
    const { setSideBar } = useAppStoreActions();
    const { index, queueLength } = usePlayerData();
    const left = Math.max(0, queueLength - index - 1);
    const tableRef = useRef<ItemListHandle | null>(null);
    const [search, setSearch] = useState<string | undefined>(undefined);
    return (
        <>
            <header className={styles.head}>
                <div className={styles.heading}>
                    <span className={styles.title}>Queue</span>
                    <span className={styles.sub}>
                        {queueLength
                            ? left
                                ? `${left} ${left === 1 ? 'song' : 'songs'} up next`
                                : 'This is the last song'
                            : 'Nothing queued yet'}
                    </span>
                </div>
                <button
                    aria-label="Close the queue"
                    className={styles.close}
                    onClick={() => setSideBar({ rightExpanded: false })}
                    type="button"
                >
                    <Icon icon="x" size={16} />
                </button>
            </header>
            <div className={styles.controls}>
                <PlayQueueListControls
                    handleSearch={setSearch}
                    searchTerm={search}
                    tableRef={tableRef}
                    type={ItemListKey.SIDE_QUEUE}
                />
            </div>
            <div className={styles.list}>
                <PlayQueue listKey={ItemListKey.SIDE_QUEUE} ref={tableRef} searchTerm={search} />
            </div>
        </>
    );
};
