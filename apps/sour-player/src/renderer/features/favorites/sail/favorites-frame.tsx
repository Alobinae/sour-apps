import clsx from 'clsx';
import { type ReactNode } from 'react';
import { useNavigate } from 'react-router';

import styles from './favorites-frame.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import {
    FavoritesThemeButton,
    useFavoritesTheme,
} from '/@/renderer/features/sour/components/playlist-theme';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem } from '/@/shared/types/domain-types';

// (0.17) the top of Sail Favorites: your newest hearts as a fanned stack of covers over a soft blur of them,
// the counts and the play buttons; under it one row of tabs, a filter box and the sort menu.

export interface FrameCover {
    id: string;
    imageId: null | string;
    imageUrl: null | string;
}

export interface SortOption {
    label: string;
    value: string;
}

export const TABS: { label: string; type: LibraryItem }[] = [
    { label: 'Songs', type: LibraryItem.SONG },
    { label: 'Albums', type: LibraryItem.ALBUM },
    { label: 'Artists', type: LibraryItem.ALBUM_ARTIST },
];

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// how long, roughly: "35 min", "2 h 10 min"
export const playLength = (ms: number) => {
    const minutes = Math.round(ms / 60000);
    if (minutes < 1) return '';
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} h ${rest} min` : `${hours} h`;
};

// text match for the filter box: every word has to be somewhere in the fields
export const matches = (query: string, ...fields: (null | string | undefined)[]) => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const text = fields.filter(Boolean).join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
};

const Stack = ({
    covers,
    itemType,
    round,
    serverId,
}: {
    covers: FrameCover[];
    itemType: LibraryItem;
    round?: boolean;
    serverId: string;
}) => {
    const shown = covers.slice(0, 3);
    if (!shown.length) {
        return (
            <div className={clsx(styles.stack, styles.stackEmpty)}>
                <span className={styles.emptyHeart}>
                    <Icon icon="favorite" size={44} />
                </span>
            </div>
        );
    }
    return (
        <div className={clsx(styles.stack, round && styles.round)} data-count={shown.length}>
            {/* the newest on top, the two before it fanned out behind */}
            {[...shown].reverse().map((cover, i) => (
                <div className={styles.stackCover} data-slot={shown.length - 1 - i} key={cover.id}>
                    <ItemImage
                        className={styles.stackImage}
                        containerClassName={styles.stackImage}
                        id={cover.imageId}
                        itemType={itemType}
                        serverId={serverId}
                        src={cover.imageUrl}
                        type="itemCard"
                    />
                </div>
            ))}
        </div>
    );
};

const Backdrop = ({
    covers,
    itemType,
    serverId,
}: {
    covers: FrameCover[];
    itemType: LibraryItem;
    serverId: string;
}) => (
    <div aria-hidden className={styles.backdrop}>
        {covers.slice(0, 4).map((cover) => (
            <ItemImage
                className={styles.backdropImage}
                containerClassName={styles.backdropImage}
                id={cover.imageId}
                itemType={itemType}
                key={cover.id}
                serverId={serverId}
                src={cover.imageUrl}
                type="itemCard"
            />
        ))}
    </div>
);

export const FavoritesFrame = ({
    actions,
    children,
    covers,
    filter,
    itemType,
    onFilter,
    onSort,
    serverId,
    sort,
    sortOptions,
    stats,
}: {
    actions?: ReactNode;
    children: ReactNode;
    covers: FrameCover[];
    filter: string;
    itemType: LibraryItem;
    onFilter: (value: string) => void;
    onSort: (value: string) => void;
    serverId: string;
    sort: string;
    sortOptions: SortOption[];
    stats: string;
}) => {
    const navigate = useNavigate();
    // your own Favorites theme (its picture or colour, behind the whole page) takes the place of the blurred covers
    const theme = useFavoritesTheme();
    const themed = !!theme?.image || !!theme?.color;
    const round = itemType === LibraryItem.ALBUM_ARTIST;
    const sortLabel = sortOptions.find((o) => o.value === sort)?.label ?? sortOptions[0]?.label;
    return (
        <>
            <header className={styles.hero}>
                {!themed && <Backdrop covers={covers} itemType={itemType} serverId={serverId} />}
                <div aria-hidden className={styles.veil} />
                <Stack covers={covers} itemType={itemType} round={round} serverId={serverId} />
                <div className={styles.heroText}>
                    <span className={styles.eyebrow}>
                        <Icon color="primary" fill="primary" icon="favorite" size={14} />
                        Everything you hearted
                    </span>
                    <h1 className={styles.title}>Favorites</h1>
                    <span className={styles.stats}>{stats}</span>
                    <div className={styles.actions}>
                        {actions}
                        <FavoritesThemeButton className={tokens.pill} />
                    </div>
                </div>
            </header>
            <div className={styles.toolbar}>
                <div aria-label="Show" className={styles.tabs} role="tablist">
                    {TABS.map((tab) => (
                        <button
                            aria-selected={itemType === tab.type}
                            className={clsx(styles.tab, itemType === tab.type && styles.tabOn)}
                            key={tab.type}
                            onClick={() => navigate(`?type=${tab.type}`, { replace: true })}
                            role="tab"
                            type="button"
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>
                <div className={styles.tools}>
                    <label className={styles.filter}>
                        <Icon icon="search" size={14} />
                        <input
                            aria-label="Filter your favorites"
                            onChange={(e) => onFilter(e.currentTarget.value)}
                            placeholder="Filter"
                            spellCheck={false}
                            type="search"
                            value={filter}
                        />
                        {filter && (
                            <button
                                aria-label="Clear the filter"
                                className={styles.clear}
                                onClick={() => onFilter('')}
                                type="button"
                            >
                                <Icon icon="x" size={12} />
                            </button>
                        )}
                    </label>
                    {sortOptions.length > 1 && (
                        <DropdownMenu position="bottom-end" width={200}>
                            <DropdownMenu.Target>
                                <button className={tokens.pill} type="button">
                                    <Icon icon="sort" size={14} />
                                    {sortLabel}
                                    <Icon icon="dropdown" size={12} />
                                </button>
                            </DropdownMenu.Target>
                            <DropdownMenu.Dropdown>
                                {sortOptions.map((option) => (
                                    <DropdownMenu.Item
                                        key={option.value}
                                        leftSection={
                                            <Icon
                                                icon="check"
                                                style={{
                                                    visibility:
                                                        option.value === sort
                                                            ? 'visible'
                                                            : 'hidden',
                                                }}
                                            />
                                        }
                                        onClick={() => onSort(option.value)}
                                    >
                                        {option.label}
                                    </DropdownMenu.Item>
                                ))}
                            </DropdownMenu.Dropdown>
                        </DropdownMenu>
                    )}
                </div>
            </div>
            {/* the songs sit in a soft bubble of their own, tinted with the same covers as the top */}
            <div className={styles.bed}>
                {!themed && <Backdrop covers={covers} itemType={itemType} serverId={serverId} />}
                <div aria-hidden className={styles.bedVeil} />
                {children}
            </div>
        </>
    );
};
