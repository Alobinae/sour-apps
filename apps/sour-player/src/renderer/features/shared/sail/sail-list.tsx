import { openContextModal } from '@mantine/modals';
import { useIsMutating } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChangeEvent, KeyboardEvent, ReactNode, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { shallow } from 'zustand/shallow';

import styles from './sail-list.module.css';

import { eventEmitter } from '/@/renderer/events/event-emitter';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { useIsPlayerFetching, usePlayer } from '/@/renderer/features/player/context/player-context';
import { ListConfigMenuFormProps } from '/@/renderer/features/shared/components/list-config-menu';
import { getListRefreshMutationKey } from '/@/renderer/features/shared/components/list-refresh-button';
import {
    getListSortOptions,
    ListSortByDropdown,
} from '/@/renderer/features/shared/components/list-sort-by-dropdown';
import { useSearchTermFilter } from '/@/renderer/features/shared/hooks/use-search-term-filter';
import { useSortByFilter } from '/@/renderer/features/shared/hooks/use-sort-by-filter';
import { useSortOrderFilter } from '/@/renderer/features/shared/hooks/use-sort-order-filter';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import {
    useCurrentServer,
    useCurrentServerId,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { LibraryItem, SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey, ListDisplayType, Play } from '/@/shared/types/types';

/*
 * (0.17) The pieces of a Sail library list page (docs/sail.md): the frame, the title row (a big title, a
 * count, Play / Shuffle) and one row of pills (sort, view, search, filters, refresh, view options). On
 * computers the frame gathers the two rows into one header panel, so a page starts with a clear block. They
 * only restyle the old page header: every pill drives the same filters, settings and actions it did.
 */

export const plural = (n: number, word: string, many = `${word}s`) =>
    `${n.toLocaleString()} ${n === 1 ? word : many}`;

// ---------- the page frame: the title and pills on top, the list filling the rest ----------

export const SailListFrame = ({
    children,
    display,
    header,
}: {
    children: ReactNode;
    display?: ListDisplayType;
    header: ReactNode;
}) => (
    <div className={clsx(tokens.tokens, styles.frame)}>
        <div className={styles.head}>
            {/* computers: one panel holding the title row and the tools row (on phones it is no box at all) */}
            <div className={styles.panel}>{header}</div>
        </div>
        <div
            // sail-list-body: a hook for src/shared/styles/sail/lists.css
            className={clsx(styles.body, 'sail-list-body')}
            data-display={display === ListDisplayType.GRID ? 'grid' : 'list'}
        >
            {children}
        </div>
    </div>
);

// the list's current view (grid, table, details), for the frame's side room
export const useListDisplay = (listKey: ItemListKey) =>
    useSettingsStore((state) => state.lists[listKey]?.display) as ListDisplayType | undefined;

// ---------- the title row ----------

export interface SailTab {
    label: string;
    value: string;
}

export const SailListTitle = ({
    actions,
    note,
    onTab,
    tab,
    tabs,
    title,
}: {
    actions?: ReactNode;
    note?: ReactNode;
    onTab?: (value: string) => void;
    tab?: string;
    tabs?: SailTab[];
    title: ReactNode;
}) => (
    <div className={styles.top}>
        <div className={styles.heading}>
            <h1 className={styles.title}>{title}</h1>
            {note !== undefined && note !== null && <span className={styles.note}>{note}</span>}
        </div>
        {(tabs || actions) && (
            <div className={styles.actions}>
                {tabs && (
                    <div aria-label="Show" className={styles.tabs} role="tablist">
                        {tabs.map((t) => (
                            <button
                                aria-selected={tab === t.value}
                                className={clsx(styles.segment, {
                                    [styles.segmentOn]: tab === t.value,
                                })}
                                key={t.value}
                                onClick={() => onTab?.(t.value)}
                                role="tab"
                                type="button"
                            >
                                {t.label}
                            </button>
                        ))}
                    </div>
                )}
                {actions}
            </div>
        )}
    </div>
);

// "1,234 albums" (or "Counting…" while the list is still being counted)
export const SailCount = ({
    count,
    loading,
    many,
    word,
}: {
    count?: number;
    loading?: boolean;
    many?: string;
    word: string;
}) => {
    if (count === undefined || count === null) return loading ? <>Counting…</> : null;
    return <>{plural(count, word, many)}</>;
};

// Play / Shuffle for the whole list (as filtered and sorted), and Play next / Add to queue (also shuffled)
// under "more"
export const SailPlayPills = ({
    itemType,
    listQuery,
}: {
    itemType: LibraryItem;
    listQuery: Record<string, any>;
}) => {
    const player = usePlayer();
    const serverId = useCurrentServerId();
    return (
        <SailPlayButtons
            onPlay={(type) => player.addToQueueByListQuery(serverId, listQuery, itemType, type)}
        />
    );
};

// working: the way of playing that is being got ready (a long list being put together), shown on its button
export const SailPlayButtons = ({
    onPlay,
    working,
}: {
    onPlay: (type: Play) => void;
    working?: Play;
}) => {
    const busy = useIsPlayerFetching();
    return (
        <>
            <button
                aria-busy={working === Play.NOW || undefined}
                className={clsx(tokens.pill, tokens.primary)}
                disabled={busy}
                onClick={() => onPlay(Play.NOW)}
                type="button"
            >
                <Icon icon="mediaPlay" size="md" />
                {working === Play.NOW ? 'Getting ready…' : 'Play'}
            </button>
            <button
                aria-busy={working === Play.SHUFFLE || undefined}
                className={clsx(tokens.pill, styles.big)}
                disabled={busy}
                onClick={() => onPlay(Play.SHUFFLE)}
                type="button"
            >
                <Icon icon="mediaShuffle" size="sm" />
                {working === Play.SHUFFLE ? 'Getting ready…' : 'Shuffle'}
            </button>
            <DropdownMenu position="bottom-end">
                <DropdownMenu.Target>
                    <button
                        aria-label="More ways to play"
                        className={clsx(styles.round, styles.roundBig)}
                        disabled={busy}
                        title="More ways to play"
                        type="button"
                    >
                        <Icon icon="ellipsisHorizontal" size="md" />
                    </button>
                </DropdownMenu.Target>
                <DropdownMenu.Dropdown>
                    <DropdownMenu.Item
                        leftSection={<Icon icon="mediaPlayNext" />}
                        onClick={() => onPlay(Play.NEXT)}
                    >
                        Play next
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                        leftSection={<Icon icon="mediaPlayLast" />}
                        onClick={() => onPlay(Play.LAST)}
                    >
                        Add to the queue
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                        leftSection={<Icon icon="mediaShuffle" />}
                        onClick={() => onPlay(Play.NEXT_SHUFFLE)}
                    >
                        Play next, shuffled
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                        leftSection={<Icon icon="mediaShuffle" />}
                        onClick={() => onPlay(Play.LAST_SHUFFLE)}
                    >
                        Add to the queue, shuffled
                    </DropdownMenu.Item>
                </DropdownMenu.Dropdown>
            </DropdownMenu>
        </>
    );
};

// ---------- the row of pills ----------

export const SailToolbar = ({ children, end }: { children: ReactNode; end?: ReactNode }) => (
    <div className={styles.toolbar} role="toolbar">
        {children}
        {end && <div className={styles.toolbarEnd}>{end}</div>}
    </div>
);

// "Sort: Name ▾" (the list's sorts in a small menu) and the A-Z / Z-A button next to it
export const SailSort = ({
    defaultOrder,
    defaultSortBy,
    itemType,
    listKey,
}: {
    defaultOrder: SortOrder;
    defaultSortBy: string;
    itemType: LibraryItem;
    listKey: ItemListKey;
}) => {
    const server = useCurrentServer();
    const { sortBy } = useSortByFilter<string>(defaultSortBy, listKey);
    const { setSortOrder, sortOrder } = useSortOrderFilter(defaultOrder, listKey);
    const label =
        getListSortOptions(itemType, server.type).find((option) => option.value === sortBy)?.name ||
        '—';
    const ascending = sortOrder !== SortOrder.DESC;
    return (
        <>
            <ListSortByDropdown
                defaultSortByValue={defaultSortBy}
                itemType={itemType}
                listKey={listKey}
                target={
                    <button className={styles.tool} title="Sort by" type="button">
                        <Icon icon="sort" size="sm" />
                        <span className={styles.toolLabel}>
                            <span className={styles.toolMuted}>Sort: </span>
                            {label}
                        </span>
                        <Icon className={styles.chevron} icon="arrowDownS" size="sm" />
                    </button>
                }
            />
            <button
                aria-label={ascending ? 'Ascending, turn around' : 'Descending, turn around'}
                className={styles.round}
                onClick={() => setSortOrder(ascending ? SortOrder.DESC : SortOrder.ASC)}
                title={ascending ? 'Ascending' : 'Descending'}
                type="button"
            >
                <Icon icon={ascending ? 'sortAsc' : 'sortDesc'} size="md" />
            </button>
        </>
    );
};

const VIEWS: { icon: keyof typeof AppIcon; label: string; value: ListDisplayType }[] = [
    { icon: 'layoutGrid', label: 'Grid', value: ListDisplayType.GRID },
    { icon: 'layoutTable', label: 'List', value: ListDisplayType.TABLE },
    { icon: 'layoutDetail', label: 'Details', value: ListDisplayType.DETAIL },
];

// grid / list (/ details for albums): the same switch as the old button, as a segmented pill
export const SailViewSwitch = ({
    details,
    listKey,
}: {
    details?: boolean;
    listKey: ItemListKey;
}) => {
    const display = useListDisplay(listKey);
    const { setList } = useSettingsStoreActions();
    const views = details ? VIEWS : VIEWS.filter((view) => view.value !== ListDisplayType.DETAIL);
    return (
        <div aria-label="View" className={styles.segmented} role="radiogroup">
            {views.map((view) => {
                const on =
                    display === view.value ||
                    // anything the switch doesn't offer shows as the list
                    (view.value === ListDisplayType.TABLE &&
                        !views.some((v) => v.value === display));
                return (
                    <button
                        aria-checked={on}
                        className={clsx(styles.segment, { [styles.segmentOn]: on })}
                        key={view.value}
                        onClick={() => setList(listKey, { display: view.value })}
                        role="radio"
                        title={`Show as ${view.label.toLowerCase()}`}
                        type="button"
                    >
                        <Icon icon={view.icon} size="sm" />
                        {view.label}
                    </button>
                );
            })}
        </div>
    );
};

const navigationIdFromState = (state: unknown): string | undefined => {
    if (state && typeof state === 'object' && 'navigationId' in state) {
        const id = (state as { navigationId: unknown }).navigationId;
        return typeof id === 'string' ? id : undefined;
    }
    return undefined;
};

// search this list: the same filter as the old search box (and its shortcut)
export const SailSearch = ({ placeholder = 'Search' }: { placeholder?: string }) => {
    const { searchTerm, setSearchTerm } = useSearchTermFilter();
    const { state } = useLocation();
    const navigationId = navigationIdFromState(state);
    return (
        <SearchBox
            defaultValue={searchTerm}
            key={navigationId ?? 'sail-list-search'}
            onSearch={(value) => setSearchTerm(value || null)}
            placeholder={placeholder}
        />
    );
};

const SearchBox = ({
    defaultValue,
    onSearch,
    placeholder,
}: {
    defaultValue?: string;
    onSearch: (value: string) => void;
    placeholder: string;
}) => {
    const ref = useRef<HTMLInputElement>(null);
    const [value, setValue] = useState(defaultValue ?? '');
    const binding = useSettingsStore((state) => state.hotkeys.bindings.localSearch, shallow);
    useHotkeys([
        [
            binding.hotkey,
            () => {
                ref.current?.focus();
                ref.current?.select();
            },
        ],
    ]);

    const change = (next: string) => {
        setValue(next);
        onSearch(next);
    };

    return (
        <label className={styles.search}>
            <Icon icon="search" size="sm" />
            <input
                aria-label={placeholder}
                onChange={(e: ChangeEvent<HTMLInputElement>) => change(e.target.value)}
                onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === 'Escape') {
                        change('');
                        ref.current?.blur();
                    }
                }}
                placeholder={placeholder}
                ref={ref}
                spellCheck={false}
                type="text"
                value={value}
            />
            {value && (
                <button
                    aria-label="Clear the search"
                    className={styles.clear}
                    onClick={() => {
                        change('');
                        ref.current?.focus();
                    }}
                    type="button"
                >
                    <Icon icon="x" size={14} />
                </button>
            )}
        </label>
    );
};

// load the list again from the server
export const SailRefresh = ({ listKey }: { listKey: ItemListKey }) => {
    const refreshing = useIsMutating({ mutationKey: getListRefreshMutationKey(listKey) }) > 0;
    return (
        <button
            aria-label="Refresh"
            className={styles.round}
            disabled={refreshing}
            onClick={() => eventEmitter.emit('ITEM_LIST_REFRESH', { key: listKey })}
            title="Refresh"
            type="button"
        >
            <Icon animate={refreshing ? 'spin' : undefined} icon="refresh" size="md" />
        </button>
    );
};

// the list's settings (columns, card lines, sizes, pages): the same window the old gear opened
export const SailViewOptions = (props: ListConfigMenuFormProps) => (
    <button
        aria-label="View options"
        className={styles.round}
        onClick={() =>
            openContextModal({
                innerProps: props,
                modal: 'listConfigSettings',
                size: 'xl',
                withCloseButton: false,
            })
        }
        title="View options"
        type="button"
    >
        <Icon icon="settings" size="md" />
    </button>
);

// a pill that opens a small menu of choices (the artist role)
export const SailMenuPill = ({
    icon,
    label,
    onPick,
    options,
    value,
}: {
    icon: keyof typeof AppIcon;
    label: string;
    onPick: (value: string) => void;
    options: { label: string; value: string }[];
    value: string;
}) => {
    const picked = options.find((option) => option.value === value);
    return (
        <DropdownMenu position="bottom-start">
            <DropdownMenu.Target>
                <button
                    className={clsx(styles.tool, { [styles.toolOn]: !!value })}
                    title={label}
                    type="button"
                >
                    <Icon icon={icon} size="sm" />
                    <span className={styles.toolLabel}>
                        <span className={styles.toolMuted}>{label}: </span>
                        {picked?.label ?? 'All'}
                    </span>
                    <Icon className={styles.chevron} icon="arrowDownS" size="sm" />
                </button>
            </DropdownMenu.Target>
            <DropdownMenu.Dropdown mah={360} style={{ overflowY: 'auto' }}>
                {options.map((option, index) => (
                    <DropdownMenu.Item
                        isSelected={option.value === value}
                        key={`${index}-${option.value}`}
                        onClick={() => onPick(option.value)}
                    >
                        {option.label}
                    </DropdownMenu.Item>
                ))}
            </DropdownMenu.Dropdown>
        </DropdownMenu>
    );
};

// a plain pill (New playlist)
export const SailPill = ({
    children,
    icon,
    onClick,
}: {
    children: ReactNode;
    icon?: keyof typeof AppIcon;
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) => (
    <button className={styles.tool} onClick={onClick} type="button">
        {icon && <Icon icon={icon} size="sm" />}
        {children}
    </button>
);
