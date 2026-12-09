import type { ContextType } from 'react';

import { closeAllModals, openModal } from '@mantine/modals';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import styles from './sail-list.module.css';

import { ListContext, useListContext } from '/@/renderer/context/list-context';
import { useAlbumListFilters } from '/@/renderer/features/albums/hooks/use-album-list-filters';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { isFilterValueSet, ListFilters } from '/@/renderer/features/shared/components/list-filters';
import { SaveAsCollectionButton } from '/@/renderer/features/shared/components/save-as-collection-button';
import { useIsSailPhone } from '/@/renderer/features/shared/sail/use-sail-desktop';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { useSongListFilters } from '/@/renderer/features/songs/hooks/use-song-list-filters';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { useAppStoreActions, useSidebarRightExpanded } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

/*
 * (0.17) Filters in the Sail look: a "Filters" pill in the page's row of pills opens the same filter controls
 * the old Filters column had (artists, genres, years, favourites...) in a drawer on the right, with Reset and
 * "Save as collection". The drawer doesn't block the page: change a filter and the list follows at once.
 * Phones get them in a sheet from the bottom instead (a dialog: Back closes it).
 */

type FilterItem = LibraryItem.ALBUM | LibraryItem.SONG;

// whether any filter is on (the search has its own pill, so it doesn't count here)
const useFiltersOn = (itemType: FilterItem) => {
    const { pageKey } = useListContext();
    const albums = useAlbumListFilters(pageKey as ItemListKey).query;
    const songs = useSongListFilters(pageKey as ItemListKey).query;
    if (itemType === LibraryItem.ALBUM) {
        return Boolean(
            isFilterValueSet(albums[FILTER_KEYS.ALBUM._CUSTOM]) ||
            isFilterValueSet(albums[FILTER_KEYS.ALBUM.ARTIST_IDS]) ||
            albums[FILTER_KEYS.ALBUM.COMPILATION] !== undefined ||
            albums[FILTER_KEYS.ALBUM.FAVORITE] !== undefined ||
            isFilterValueSet(albums[FILTER_KEYS.ALBUM.GENRE_ID]) ||
            albums[FILTER_KEYS.ALBUM.HAS_RATING] !== undefined ||
            isFilterValueSet(albums[FILTER_KEYS.ALBUM.MAX_YEAR]) ||
            isFilterValueSet(albums[FILTER_KEYS.ALBUM.MIN_YEAR]) ||
            albums[FILTER_KEYS.ALBUM.RECENTLY_PLAYED] !== undefined,
        );
    }
    return Boolean(
        isFilterValueSet(songs[FILTER_KEYS.SONG._CUSTOM]) ||
        isFilterValueSet(songs[FILTER_KEYS.SONG.ARTIST_IDS]) ||
        songs[FILTER_KEYS.SONG.FAVORITE] !== undefined ||
        isFilterValueSet(songs[FILTER_KEYS.SONG.GENRE_ID]) ||
        isFilterValueSet(songs[FILTER_KEYS.SONG.MAX_YEAR]) ||
        isFilterValueSet(songs[FILTER_KEYS.SONG.MIN_YEAR]),
    );
};

export const SailFilters = ({ itemType }: { itemType: FilterItem }) => {
    const [open, setOpen] = useState(false);
    const on = useFiltersOn(itemType);
    const phone = useIsSailPhone();
    const context = useListContext();
    // the queue opens in the same spot: opening it closes the filters, and opening the filters closes it
    const queueOpen = useSidebarRightExpanded();
    const { setSideBar } = useAppStoreActions();
    useEffect(() => {
        if (queueOpen) setOpen(false);
    }, [queueOpen]);
    return (
        <>
            <button
                aria-expanded={phone ? undefined : open}
                aria-pressed={on}
                className={clsx(styles.tool, styles.filters, { [styles.toolOn]: on || open })}
                onClick={() => {
                    if (phone) {
                        openFiltersSheet(itemType, context);
                        return;
                    }
                    if (!open && queueOpen) setSideBar({ rightExpanded: false });
                    setOpen(!open);
                }}
                title={on ? 'Filters (some are on)' : 'Filters'}
                type="button"
            >
                <Icon icon="filter" size="sm" />
                {on ? 'Filters on' : 'Filters'}
            </button>
            {!phone && (
                <FiltersDrawer itemType={itemType} onClose={() => setOpen(false)} open={open} />
            )}
        </>
    );
};

const FiltersDrawer = ({
    itemType,
    onClose,
    open,
}: {
    itemType: FilterItem;
    onClose: () => void;
    open: boolean;
}) => {
    const calm = useSourStore((s) => !!s.look.reducedMotion || !!s.look.simple);

    // Esc closes it (unless something inside it, like an open list of choices, took the key)
    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e: globalThis.KeyboardEvent) => {
            if (e.key === 'Escape' && !e.defaultPrevented) onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    const drawer = (
        <AnimatePresence>
            {open && (
                <motion.aside
                    animate={{ opacity: 1, x: 0 }}
                    aria-label="Filters"
                    className={clsx(tokens.tokens, styles.drawer)}
                    exit={{ opacity: 0, x: calm ? 0 : 24 }}
                    initial={{ opacity: 0, x: calm ? 0 : 24 }}
                    key="sail-filters"
                    transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
                >
                    <FiltersBody itemType={itemType} onClose={onClose} />
                </motion.aside>
            )}
        </AnimatePresence>
    );

    // over the page, between the top bar and the player (like the queue), not inside the moving page
    const layout = typeof document !== 'undefined' ? document.getElementById('sail-layout') : null;
    return layout ? createPortal(drawer, layout) : drawer;
};

const FiltersBody = ({ itemType, onClose }: { itemType: FilterItem; onClose: () => void }) => {
    const { pageKey } = useListContext();
    const albums = useAlbumListFilters(pageKey as ItemListKey);
    const songs = useSongListFilters(pageKey as ItemListKey);
    const reset = itemType === LibraryItem.ALBUM ? albums.clear : songs.clear;
    return (
        <>
            <header className={styles.drawerHead}>
                <div className={styles.drawerHeading}>
                    <span className={styles.drawerTitle}>Filters</span>
                    <span className={styles.drawerSub}>
                        {itemType === LibraryItem.ALBUM
                            ? 'Show only the albums you want'
                            : 'Show only the songs you want'}
                    </span>
                </div>
                <div className={styles.drawerButtons}>
                    <button
                        className={clsx(styles.tool, styles.small)}
                        onClick={reset}
                        title="Turn every filter off"
                        type="button"
                    >
                        Reset
                    </button>
                    <button
                        aria-label="Close the filters"
                        className={clsx(styles.round, styles.close)}
                        onClick={onClose}
                        title="Close"
                        type="button"
                    >
                        <Icon icon="x" size={16} />
                    </button>
                </div>
            </header>
            <div className={styles.drawerBody}>
                <ListFilters itemType={itemType} />
            </div>
            <div className={styles.drawerFoot}>
                <SaveAsCollectionButton fullWidth itemType={itemType} />
            </div>
        </>
    );
};

// ---------- phones: the same filters in a sheet from the bottom ----------

// (a dialog is drawn outside the page, so it gets the page's list with it: which list the filters change)
const openFiltersSheet = (itemType: FilterItem, context: ContextType<typeof ListContext>) =>
    openModal({
        children: (
            <ListContext.Provider value={context}>
                <FiltersSheet itemType={itemType} />
            </ListContext.Provider>
        ),
        title: 'Filters',
    });

const FiltersSheet = ({ itemType }: { itemType: FilterItem }) => {
    const { pageKey } = useListContext();
    const albums = useAlbumListFilters(pageKey as ItemListKey);
    const songs = useSongListFilters(pageKey as ItemListKey);
    const reset = itemType === LibraryItem.ALBUM ? albums.clear : songs.clear;
    return (
        <div className={clsx(tokens.tokens, styles.sheet)}>
            <p className={styles.sheetSub}>
                {itemType === LibraryItem.ALBUM
                    ? 'Show only the albums you want. The list changes as you pick.'
                    : 'Show only the songs you want. The list changes as you pick.'}
            </p>
            <ListFilters itemType={itemType} />
            <div className={styles.sheetFoot}>
                <SaveAsCollectionButton fullWidth itemType={itemType} />
                <div className={styles.sheetButtons}>
                    <button className={styles.tool} onClick={reset} type="button">
                        Reset
                    </button>
                    <button
                        className={clsx(tokens.pill, tokens.primary)}
                        onClick={() => closeAllModals()}
                        type="button"
                    >
                        Done
                    </button>
                </div>
            </div>
        </div>
    );
};
