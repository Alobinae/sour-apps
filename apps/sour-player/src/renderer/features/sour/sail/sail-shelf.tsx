import { AnimatePresence, motion, PresenceContext } from 'motion/react';
import { useEffect, useRef } from 'react';

import styles from './sail-shelf.module.css';

import { SidebarCollectionList } from '/@/renderer/features/sidebar/components/sidebar-collection-list';
import {
    SidebarPlaylistAddDragContext,
    SidebarPlaylistList,
    SidebarSharedPlaylistList,
    useSidebarPlaylistAddDragMonitor,
} from '/@/renderer/features/sidebar/components/sidebar-playlist-list';
import { SidebarPins } from '/@/renderer/features/sour/components/look';
import { SidebarFriends } from '/@/renderer/features/sour/components/sidebar-friends';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { useSidebarPlaylistList } from '/@/renderer/store/settings.store';
import { Accordion } from '/@/shared/components/accordion/accordion';
import { Icon } from '/@/shared/components/icon/icon';

// The shelf: what the old sidebar listed (pins, collections, playlists and friend activity) in a drawer
// that slides in from the left. A click outside, Esc or going to a page closes it; dragging songs onto a
// playlist in it still works (a drag isn't a click).
export const SailShelf = ({ onClose, open }: { onClose: () => void; open: boolean }) => {
    const calm = useSourStore((s) => !!s.look.reducedMotion || !!s.look.simple);
    const ref = useRef<HTMLElement>(null);

    useEffect(() => {
        if (!open) return undefined;
        const onClick = (e: MouseEvent) => {
            const target = e.target as HTMLElement | null;
            if (!target?.isConnected || ref.current?.contains(target)) return;
            // its own button, and anything in a pop-up layer (menus, dialogs opened from the shelf)
            if (target.closest('[data-sail-shelf-toggle], [data-portal], [role="dialog"]')) return;
            onClose();
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) onClose();
        };
        document.addEventListener('click', onClick, true);
        window.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('click', onClick, true);
            window.removeEventListener('keydown', onKey);
        };
    }, [onClose, open]);

    return (
        <AnimatePresence>
            {open && (
                <motion.aside
                    animate={{ opacity: 1, x: 0 }}
                    aria-label="Shelf"
                    className={styles.shelf}
                    exit={{ opacity: 0, x: calm ? 0 : -18 }}
                    id="sail-shelf"
                    initial={{ opacity: 0, x: calm ? 0 : -18 }}
                    key="sail-shelf"
                    ref={ref}
                    transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
                >
                    <header className={styles.head}>
                        <div className={styles.heading}>
                            <span className={styles.title}>Shelf</span>
                            <span className={styles.sub}>Your pins, playlists and friends</span>
                        </div>
                        <button
                            aria-label="Close the shelf"
                            className={styles.close}
                            onClick={onClose}
                            type="button"
                        >
                            <Icon icon="x" size={16} />
                        </button>
                    </header>
                    <div className={styles.scroll}>
                        {/* the playlist rows animate too, and the closing shelf waited for theirs to finish: a row
                            that changed just then never did, and the shelf stayed there, invisible */}
                        <PresenceContext.Provider value={null}>
                            <ShelfSections />
                        </PresenceContext.Provider>
                    </div>
                </motion.aside>
            )}
        </AnimatePresence>
    );
};

const ShelfSections = () => {
    const simple = useSourStore((s) => !!s.look.simple);
    const playlists = useSidebarPlaylistList();
    const isAddDragActive = useSidebarPlaylistAddDragMonitor();
    return (
        <Accordion
            classNames={{
                chevron: styles.chevron,
                content: styles.content,
                control: styles.control,
                item: styles.item,
                label: styles.label,
                panel: styles.panel,
                root: styles.root,
            }}
            defaultValue={['pins', 'collections', 'playlists', 'shared-playlists', 'friends']}
            multiple
        >
            {/* Simple mode: just the playlists, like the old sidebar */}
            {!simple && <SidebarPins />}
            <SidebarCollectionList />
            {playlists && (
                <SidebarPlaylistAddDragContext.Provider value={isAddDragActive}>
                    <SidebarPlaylistList />
                    <SidebarSharedPlaylistList />
                </SidebarPlaylistAddDragContext.Provider>
            )}
            {!simple && <SidebarFriends />}
        </Accordion>
    );
};
