import { useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Fragment, KeyboardEvent, MouseEvent, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { queryKeys } from '/@/renderer/api/query-keys';
import { SONG_TABLE_COLUMNS } from '/@/renderer/components/item-list/item-table-list/default-columns';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { folderQueries } from '/@/renderer/features/folders/api/folder-api';
import { FolderListView } from '/@/renderer/features/folders/components/folder-list-content';
import { useFolderListFilters } from '/@/renderer/features/folders/hooks/use-folder-list-filters';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { SONG_DISPLAY_TYPES } from '/@/renderer/features/shared/components/list-config-menu';
import {
    plural,
    SailListFrame,
    SailListTitle,
    SailPlayButtons,
    SailSearch,
    SailSort,
    SailToolbar,
    SailViewOptions,
} from '/@/renderer/features/shared/sail/sail-list';
import styles from '/@/renderer/features/shared/sail/sail-list.module.css';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { useDragDrop } from '/@/renderer/hooks/use-drag-drop';
import { useCurrentServerId } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { useMergedRef } from '/@/shared/hooks/use-merged-ref';
import { Folder, LibraryItem, SongListSort, SortOrder } from '/@/shared/types/domain-types';
import { DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';
import { ItemListKey, ListDisplayType, Play } from '/@/shared/types/types';

/*
 * (0.17) Library > Folders in the Sail look: where you are as a row of pills (All folders > Artist > Album),
 * the folders here as rows (a folder icon, the name, what's inside), and the songs of the folder under them
 * in the songs table. Same data, sorting, search, drag and drop and right-click menus as the old page
 * (folder-list-content.tsx); the old tree column isn't shown (the pills and rows take its place).
 */

// the folder query, as the old page asks it (sorted and searched the same way)
const useFolderOptions = () => {
    const serverId = useCurrentServerId();
    const { query } = useFolderListFilters();
    const searchTerm = query[FILTER_KEYS.SHARED.SEARCH_TERM] as string | undefined;
    const sortBy = (query[FILTER_KEYS.SHARED.SORT_BY] as SongListSort) || SongListSort.NAME;
    const sortOrder = (query[FILTER_KEYS.SHARED.SORT_ORDER] as SortOrder) || SortOrder.ASC;
    return (id: string) =>
        folderQueries.folder({ query: { id, searchTerm, sortBy, sortOrder }, serverId });
};

const insideNote = (folders: number, songs: number) => {
    if (!folders && !songs) return 'Empty';
    if (!folders) return plural(songs, 'song');
    if (!songs) return plural(folders, 'folder');
    return `${plural(folders, 'folder')} · ${plural(songs, 'song')}`;
};

export const SailFolderList = () => (
    <SailListFrame display={ListDisplayType.TABLE} header={<SailFolderHeader />}>
        <Suspense fallback={<Spinner container />}>
            <SailFolderBody />
        </Suspense>
    </SailListFrame>
);

// ---------- the top: the folder's name, what's in it, Play / Shuffle, where you are, the pills ----------

const SailFolderHeader = () => {
    const { t } = useTranslation();
    const serverId = useCurrentServerId();
    const player = usePlayer();
    const { currentFolderId, folderPath } = useFolderListFilters();
    const options = useFolderOptions();
    const current = useQuery({ ...options(currentFolderId), staleTime: 1000 * 60 });
    const children = current.data?.children;
    const here = folderPath[folderPath.length - 1];

    return (
        <>
            <SailListTitle
                actions={
                    here ? (
                        <SailPlayButtons
                            onPlay={(type) =>
                                player.addToQueueByFetch(
                                    serverId,
                                    [here.id],
                                    LibraryItem.FOLDER,
                                    type,
                                )
                            }
                        />
                    ) : undefined
                }
                note={
                    children
                        ? insideNote(children.folders?.length ?? 0, children.songs?.length ?? 0)
                        : current.isFetching
                          ? 'Counting…'
                          : null
                }
                title={here?.name ?? t('page.folderList.title')}
            />
            {folderPath.length > 0 && <Crumbs />}
            <SailToolbar
                end={
                    <>
                        <FolderRefresh />
                        <SailViewOptions
                            displayTypes={[
                                { hidden: true, value: ListDisplayType.GRID },
                                ...SONG_DISPLAY_TYPES,
                            ]}
                            listKey={ItemListKey.SONG}
                            optionsConfig={{
                                grid: {
                                    itemsPerPage: { hidden: true },
                                    pagination: { hidden: true },
                                },
                                table: {
                                    itemsPerPage: { hidden: true },
                                    pagination: { hidden: true },
                                },
                            }}
                            tableColumnsData={SONG_TABLE_COLUMNS}
                        />
                    </>
                }
            >
                <SailSort
                    defaultOrder={SortOrder.ASC}
                    defaultSortBy={SongListSort.ID}
                    itemType={LibraryItem.FOLDER}
                    listKey={ItemListKey.FOLDER}
                />
                <SailSearch placeholder="Search this folder" />
            </SailToolbar>
        </>
    );
};

// All folders > Artist > Album: pills, the last one is where you are
const Crumbs = () => {
    const { folderPath, navigateToPathIndex, setFolderPath } = useFolderListFilters();
    const ref = useRef<HTMLElement>(null);

    // a long path: keep the end (where you are) in sight
    useEffect(() => {
        const row = ref.current;
        if (row) row.scrollLeft = row.scrollWidth;
    }, [folderPath.length]);

    return (
        <nav aria-label="Where you are" className={styles.crumbs} ref={ref}>
            <button
                className={clsx(styles.tool, styles.crumb)}
                onClick={() => setFolderPath([])}
                title="All folders"
                type="button"
            >
                <Icon icon="home" size="sm" />
                All folders
            </button>
            {folderPath.map((folder, index) => {
                const here = index === folderPath.length - 1;
                return (
                    <Fragment key={`${folder.id}-${index}`}>
                        <Icon className={styles.crumbGap} icon="arrowRightS" size="sm" />
                        <button
                            aria-current={here ? 'page' : undefined}
                            className={clsx(styles.tool, styles.crumb, {
                                [styles.crumbHere]: here,
                            })}
                            onClick={here ? undefined : () => navigateToPathIndex(index)}
                            title={folder.name}
                            type="button"
                        >
                            <span className={styles.toolLabel}>{folder.name}</span>
                        </button>
                    </Fragment>
                );
            })}
        </nav>
    );
};

// read the folders from the server again
const FolderRefresh = () => {
    const serverId = useCurrentServerId();
    const queryClient = useQueryClient();
    const [busy, setBusy] = useState(false);
    return (
        <button
            aria-label="Refresh"
            className={styles.round}
            disabled={busy}
            onClick={() => {
                setBusy(true);
                void queryClient
                    .invalidateQueries({ queryKey: queryKeys.folders.folder(serverId) })
                    .finally(() => setBusy(false));
            }}
            title="Refresh"
            type="button"
        >
            <Icon animate={busy ? 'spin' : undefined} icon="refresh" size="md" />
        </button>
    );
};

// ---------- the folders and songs of the folder you are in ----------

const SailFolderBody = () => {
    const { currentFolderId, navigateToFolder, query } = useFolderListFilters();
    const options = useFolderOptions();
    const folderQuery = useSuspenseQuery({ ...options(currentFolderId), staleTime: 1000 * 60 });
    const folders = folderQuery.data?.children?.folders ?? [];
    const songs = folderQuery.data?.children?.songs ?? [];

    if (!folders.length && !songs.length) {
        const searching = !!query[FILTER_KEYS.SHARED.SEARCH_TERM];
        return (
            <div>
                <div className={styles.empty}>
                    <span className={styles.emptyTitle}>
                        {searching ? 'Nothing here matches your search' : 'This folder is empty'}
                    </span>
                    <span>
                        {searching
                            ? 'Try fewer letters, or clear the search.'
                            : 'Go back with the pills above.'}
                    </span>
                </div>
            </div>
        );
    }

    // the songs table shows only this folder's songs (its folders are the rows above it)
    const songsOnly = {
        ...folderQuery,
        data: { ...folderQuery.data, children: { folders: [], songs } },
    } as typeof folderQuery;

    return (
        <div className={styles.folderBody}>
            {folders.length > 0 && (
                <div
                    className={clsx(styles.folderList, {
                        [styles.folderListWithSongs]: songs.length > 0,
                    })}
                >
                    <div className={styles.folderGrid}>
                        {folders.map((folder) => (
                            <FolderRow
                                folder={folder}
                                key={folder.id}
                                onOpen={() => navigateToFolder(folder.id, folder.name)}
                            />
                        ))}
                    </div>
                </div>
            )}
            {songs.length > 0 && (
                <section className={styles.folderSongs}>
                    {folders.length > 0 && <h2 className={styles.sectionTitle}>Songs here</h2>}
                    <div className={styles.folderTable}>
                        <FolderListView folderQuery={songsOnly} />
                    </div>
                </section>
            )}
        </div>
    );
};

// one folder: click to open it, the play button plays everything in it, right-click for the menu, drag it
// onto a playlist or the queue. What's inside shows once the row has been on screen for a moment.
const FolderRow = ({ folder, onOpen }: { folder: Folder; onOpen: () => void }) => {
    const serverId = useCurrentServerId();
    const player = usePlayer();
    const options = useFolderOptions();
    const { ref: seenRef, seen } = useSeen();
    const known = folder.children;
    const inside = useQuery({
        ...options(folder.id),
        enabled: seen && !known,
        retry: false,
        staleTime: 1000 * 60 * 5,
    });
    const children = known ?? inside.data?.children;

    const { isDragging, ref: dragRef } = useDragDrop<HTMLDivElement>({
        drag: {
            getId: () => [folder.id],
            getItem: () => [folder],
            itemType: LibraryItem.FOLDER,
            operation: [DragOperation.ADD],
            target: DragTarget.FOLDER,
        },
        isEnabled: true,
    });
    const ref = useMergedRef(dragRef, seenRef);

    const openMenu = (e: MouseEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        ContextMenuController.call({
            cmd: { items: [folder], type: LibraryItem.FOLDER },
            event: e,
        });
    };

    return (
        <div
            className={clsx(styles.folder, { [styles.folderDragging]: isDragging })}
            onClick={onOpen}
            onContextMenu={openMenu}
            onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    onOpen();
                }
            }}
            ref={ref}
            role="button"
            tabIndex={0}
            title={folder.name}
        >
            <span className={styles.folderIcon}>
                <Icon icon="folder" size="md" />
            </span>
            <span className={styles.folderText}>
                <span className={styles.folderName}>{folder.name}</span>
                <span className={styles.folderCount}>
                    {children
                        ? insideNote(children.folders?.length ?? 0, children.songs?.length ?? 0)
                        : inside.isError
                          ? 'Folder'
                          : '…'}
                </span>
            </span>
            <button
                aria-label={`Play ${folder.name}`}
                className={styles.folderPlay}
                onClick={(e) => {
                    e.stopPropagation();
                    player.addToQueueByFetch(serverId, [folder.id], LibraryItem.FOLDER, Play.NOW);
                }}
                onKeyDown={(e) => e.stopPropagation()}
                title={`Play ${folder.name}`}
                type="button"
            >
                <Icon icon="mediaPlay" size="sm" />
            </button>
        </div>
    );
};

// ---------- "has this row been on screen for a moment?" (one shared watcher for all the rows) ----------

const SEEN_AFTER_MS = 250;
const onSeen = new Map<Element, () => void>();
const timers = new Map<Element, number>();
let watcher: IntersectionObserver | null = null;

const forget = (el: Element) => {
    onSeen.delete(el);
    const timer = timers.get(el);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.delete(el);
    watcher?.unobserve(el);
};

const getWatcher = () => {
    if (!watcher && typeof IntersectionObserver !== 'undefined') {
        watcher = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                const el = entry.target;
                if (entry.isIntersecting) {
                    if (timers.has(el)) continue;
                    timers.set(
                        el,
                        window.setTimeout(() => {
                            timers.delete(el);
                            const done = onSeen.get(el);
                            forget(el);
                            done?.();
                        }, SEEN_AFTER_MS),
                    );
                } else {
                    const timer = timers.get(el);
                    if (timer !== undefined) window.clearTimeout(timer);
                    timers.delete(el);
                }
            }
        });
    }
    return watcher;
};

const useSeen = () => {
    const ref = useRef<HTMLDivElement | null>(null);
    // without a watcher (very old engines) every row counts as seen
    const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
    useEffect(() => {
        const el = ref.current;
        const io = getWatcher();
        if (seen || !el || !io) return undefined;
        onSeen.set(el, () => setSeen(true));
        io.observe(el);
        return () => forget(el);
    }, [seen]);
    return { ref, seen };
};
