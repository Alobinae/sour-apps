import { QueryFunction, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
    Fragment,
    KeyboardEvent,
    memo,
    MouseEvent,
    Suspense,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';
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
 * in the songs table. Same data, sorting, search, drag and drop, picking several (Ctrl / Shift click) and
 * right-click menus as the old page (folder-list-content.tsx); the old tree column isn't shown (the pills and
 * rows take its place).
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
    const queryClient = useQueryClient();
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
                <FolderGrid
                    folders={folders}
                    // a new folder starts at the top with nothing picked
                    key={currentFolderId}
                    onOpen={(folder) => {
                        // its count may have failed (a blip): ask again instead of opening onto the error
                        const { queryKey } = options(folder.id);
                        if (queryClient.getQueryState(queryKey)?.status === 'error') {
                            queryClient.resetQueries({ exact: true, queryKey });
                        }
                        hurry(folder.id);
                        navigateToFolder(folder.id, folder.name);
                    }}
                    withSongs={songs.length > 0}
                />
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

// ---------- the folders as rows: only the rows near the screen are drawn (a server's top folder can hold
// thousands of artists), and only a few of their counts are asked for at a time ----------

const ROW_H = 56; // .folder height
const ROW_GAP = 8; // .folder-grid gap
const STRIDE = ROW_H + ROW_GAP;
const PAD_TOP = 4; // .folder-list padding
const PAD_BOTTOM = 12;
const OVERSCAN = 4; // rows drawn above and below the ones on screen

const rowAtScroll = (scrollTop: number) => Math.max(0, Math.floor((scrollTop - PAD_TOP) / STRIDE));

// Click opens a folder; Ctrl (or Cmd) click picks it, Shift click picks a run of them. Dragging or right-clicking
// a picked folder takes all the picked ones. Arrow keys move between rows (with Shift they pick too), Ctrl+A
// picks them all, Esc lets go.
const FolderGrid = ({
    folders,
    onOpen,
    withSongs,
}: {
    folders: Folder[];
    onOpen: (folder: Folder) => void;
    withSongs: boolean;
}) => {
    const scrollRef = useRef<HTMLDivElement>(null);
    const gridRef = useRef<HTMLDivElement>(null);
    const focusLater = useRef<null | number>(null);
    const [cols, setCols] = useState(1);
    const [viewH, setViewH] = useState(0);
    const [topRow, setTopRow] = useState(0);
    const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
    const [anchor, setAnchor] = useState<null | number>(null);

    // how many columns the CSS gives the grid, and how tall the scrolling window is
    useLayoutEffect(() => {
        const scroller = scrollRef.current;
        const grid = gridRef.current;
        if (!scroller || !grid) return undefined;
        const measure = () => {
            const tracks = getComputedStyle(grid)
                .gridTemplateColumns.split(' ')
                .filter(Boolean).length;
            setCols(Math.max(1, tracks));
            setViewH(scroller.clientHeight);
        };
        measure();
        window.addEventListener('resize', measure);
        const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
        resize?.observe(scroller);
        return () => {
            window.removeEventListener('resize', measure);
            resize?.disconnect();
        };
    }, []);

    // a row asked for by the keyboard that wasn't drawn yet: focus it once it is
    useEffect(() => {
        const index = focusLater.current;
        if (index === null) return;
        const row = gridRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`);
        if (row) {
            focusLater.current = null;
            row.focus();
        }
    });

    const count = folders.length;
    const rows = Math.ceil(count / cols);
    const onScreen = viewH ? Math.ceil(viewH / STRIDE) + 1 : 12;
    const top = Math.min(topRow, Math.max(0, rows - onScreen));
    const first = Math.max(0, top - OVERSCAN);
    const last = Math.min(rows, top + onScreen + OVERSCAN);
    const shown = folders.slice(first * cols, last * cols);
    const pickedFolders = picked.size ? folders.filter((folder) => picked.has(folder.id)) : [];

    const pickRun = (from: number, to: number) => {
        const [a, b] = from < to ? [from, to] : [to, from];
        setPicked(new Set(folders.slice(a, b + 1).map((folder) => folder.id)));
    };

    const toggle = (index: number) => {
        const id = folders[index].id;
        const next = new Set(picked);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setPicked(next);
        setAnchor(index);
    };

    const pickOnly = (index: number) => {
        setPicked(new Set([folders[index].id]));
        setAnchor(index);
    };

    const onClick = (index: number, e: MouseEvent<HTMLDivElement>) => {
        if (e.ctrlKey || e.metaKey) toggle(index);
        else if (e.shiftKey) {
            pickRun(anchor ?? index, index);
            if (anchor === null) setAnchor(index);
        } else onOpen(folders[index]);
    };

    const focusRow = (index: number) => {
        const scroller = scrollRef.current;
        if (!scroller) return;
        const rowTop = PAD_TOP + Math.floor(index / cols) * STRIDE;
        if (rowTop - PAD_TOP < scroller.scrollTop) scroller.scrollTop = rowTop - PAD_TOP;
        else if (rowTop + ROW_H + PAD_BOTTOM > scroller.scrollTop + scroller.clientHeight) {
            scroller.scrollTop = rowTop + ROW_H + PAD_BOTTOM - scroller.clientHeight;
        }
        const row = gridRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`);
        if (row) {
            row.focus();
            return;
        }
        focusLater.current = index;
        setTopRow(rowAtScroll(scroller.scrollTop));
    };

    const onKeyDown = (index: number, e: KeyboardEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget) return;
        const mod = e.ctrlKey || e.metaKey;
        if (e.key === ' ' && mod) {
            e.preventDefault();
            toggle(index);
            return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen(folders[index]);
            return;
        }
        if (e.key === 'Escape' && picked.size) {
            e.preventDefault();
            setPicked(new Set());
            setAnchor(null);
            return;
        }
        if (mod && e.key.toLowerCase() === 'a') {
            e.preventDefault();
            setPicked(new Set(folders.map((folder) => folder.id)));
            return;
        }
        const row = Math.floor(index / cols);
        let next: number | undefined;
        if (e.key === 'ArrowLeft') next = Math.max(0, index - 1);
        else if (e.key === 'ArrowRight') next = Math.min(count - 1, index + 1);
        else if (e.key === 'ArrowUp') next = index - cols >= 0 ? index - cols : index;
        else if (e.key === 'ArrowDown') {
            next =
                index + cols < count
                    ? index + cols
                    : Math.floor((count - 1) / cols) > row
                      ? count - 1
                      : index;
        } else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = count - 1;
        if (next === undefined) return;
        e.preventDefault();
        if (e.shiftKey) {
            pickRun(anchor ?? index, next);
            if (anchor === null) setAnchor(index);
        }
        focusRow(next);
    };

    return (
        <div
            className={clsx(styles.folderList, { [styles.folderListWithSongs]: withSongs })}
            onScroll={(e) => setTopRow(rowAtScroll(e.currentTarget.scrollTop))}
            ref={scrollRef}
        >
            <div style={{ height: rows * STRIDE - (rows ? ROW_GAP : 0) }}>
                <div
                    aria-label="Folders"
                    aria-multiselectable
                    className={styles.folderGrid}
                    ref={gridRef}
                    role="listbox"
                    style={{ transform: `translateY(${first * STRIDE}px)` }}
                >
                    {shown.map((folder, i) => {
                        const index = first * cols + i;
                        const on = picked.has(folder.id);
                        return (
                            <FolderRow
                                folder={folder}
                                group={on ? pickedFolders : undefined}
                                index={index}
                                key={folder.id}
                                onClick={onClick}
                                onKeyDown={onKeyDown}
                                onPickOnly={pickOnly}
                                picked={on}
                                total={count}
                            />
                        );
                    })}
                </div>
            </div>
        </div>
    );
};

// one folder: click to open it, the play button plays everything in it, right-click for the menu, drag it
// onto a playlist or the queue (with the other picked folders, if it is picked). What's inside shows once the
// row has been on screen for a moment. (memo: scrolling the list doesn't redraw the rows already there)
const FolderRow = memo(function FolderRow({
    folder,
    group,
    index,
    onClick,
    onKeyDown,
    onPickOnly,
    picked,
    total,
}: {
    folder: Folder;
    group?: Folder[];
    index: number;
    onClick: (index: number, e: MouseEvent<HTMLDivElement>) => void;
    onKeyDown: (index: number, e: KeyboardEvent<HTMLDivElement>) => void;
    onPickOnly: (index: number) => void;
    picked: boolean;
    total: number;
}) {
    const serverId = useCurrentServerId();
    const player = usePlayer();
    const options = useFolderOptions();
    const { ref: seenRef, seen } = useSeen();
    // Never trust the contents a folder came with in its parent's listing: Subsonic and Navidrome list every
    // folder with empty placeholder contents, which read as "Empty". Ask for the folder itself.
    const base = options(folder.id);
    const fetchFolder = base.queryFn as QueryFunction<Folder>;
    const inside = useQuery({
        ...base,
        enabled: seen,
        queryFn: (context) => countInTurn(folder.id, context.signal, () => fetchFolder(context)),
        retry: false,
        staleTime: 1000 * 60 * 5,
    });
    const children = inside.data?.children;
    const items = group?.length ? group : [folder];

    const { isDragging, ref: dragRef } = useDragDrop<HTMLDivElement>({
        drag: {
            getId: () => items.map((item) => item.id),
            getItem: () => items,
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
        // a folder that isn't picked: the menu is for it alone
        if (!picked) onPickOnly(index);
        ContextMenuController.call({
            cmd: { items: picked ? items : [folder], type: LibraryItem.FOLDER },
            event: e,
        });
    };

    return (
        <div
            aria-posinset={index + 1}
            aria-selected={picked}
            aria-setsize={total}
            className={clsx(styles.folder, {
                [styles.folderDragging]: isDragging,
                [styles.folderPicked]: picked,
            })}
            data-index={index}
            onClick={(e) => onClick(index, e)}
            onContextMenu={openMenu}
            onKeyDown={(e) => onKeyDown(index, e)}
            ref={ref}
            role="option"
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
});

// ---------- what's inside each row: at most a few folders asked for at once ----------

const COUNTS_AT_ONCE = 4;
let counting = 0;
const waiting: { go: () => void; id: string }[] = [];

// a count finished: its turn passes straight to the next one waiting
const nextTurn = () => {
    const next = waiting.shift();
    if (next) next.go();
    else counting -= 1;
};

// wait for a turn; a row that leaves the screen (its query is cancelled) drops out of the line
const takeTurn = (id: string, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
            reject(signal.reason ?? new Error('Cancelled'));
            return;
        }
        if (counting < COUNTS_AT_ONCE) {
            counting += 1;
            resolve();
            return;
        }
        const entry = {
            go: () => {
                signal.removeEventListener('abort', leave);
                resolve();
            },
            id,
        };
        const leave = () => {
            const at = waiting.indexOf(entry);
            if (at >= 0) waiting.splice(at, 1);
            reject(signal.reason ?? new Error('Cancelled'));
        };
        waiting.push(entry);
        signal.addEventListener('abort', leave, { once: true });
    });

const countInTurn = async <T,>(id: string, signal: AbortSignal, task: () => Promise<T> | T) => {
    await takeTurn(id, signal);
    try {
        return await task();
    } finally {
        nextTurn();
    }
};

// opening a folder whose count is still waiting in line: ask for it now (the open folder uses the same answer)
const hurry = (id: string) => {
    const at = waiting.findIndex((entry) => entry.id === id);
    if (at < 0) return;
    const [entry] = waiting.splice(at, 1);
    counting += 1;
    entry.go();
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
