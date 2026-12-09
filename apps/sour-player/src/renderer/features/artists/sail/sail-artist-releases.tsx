import { UseSuspenseQueryResult } from '@tanstack/react-query';
import clsx from 'clsx';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import styles from './sail-artist.module.css';

import { useArtistAlbumsGrouped } from '/@/renderer/features/artists/hooks/use-artist-albums-grouped';
import {
    plural,
    SearchPill,
    SectionPlay,
    useGridColumns,
} from '/@/renderer/features/artists/sail/sail-artist-bits';
import { AlbumCard } from '/@/renderer/features/artists/sail/sail-artist-cards';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    CLIENT_SIDE_ALBUM_FILTERS,
    ListSortByDropdownControlled,
} from '/@/renderer/features/shared/components/list-sort-by-dropdown';
import { searchLibraryItems } from '/@/renderer/features/shared/utils';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { useAppStore, useCurrentServerId } from '/@/renderer/store';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { sortAlbumList } from '/@/shared/api/utils';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import {
    Album,
    AlbumListResponse,
    AlbumListSort,
    LibraryItem,
    SortOrder,
} from '/@/shared/types/domain-types';

// one kind of release (Albums, Singles & EPs, Appears on...): whole rows of covers, the rest behind "Show all"
const ReleaseGroup = ({
    albums,
    discographyLink,
    routeId,
    rows,
    searching,
    title,
}: {
    albums: Album[];
    discographyLink: string;
    routeId: string;
    rows: number;
    searching: boolean;
    title: React.ReactNode | string;
}) => {
    const player = usePlayer();
    const serverId = useCurrentServerId();
    const [open, setOpen] = useState(false);
    const { columns, ref } = useGridColumns();
    const limit = open || searching ? albums.length : columns * rows;
    const shown = albums.slice(0, limit);

    return (
        <section
            aria-label={typeof title === 'string' ? title : undefined}
            className={styles.section}
        >
            <div className={styles.head}>
                <div className={styles.headTitle}>
                    <h2 className={tokens.sectionTitle}>{title}</h2>
                    <span className={styles.count}>{albums.length}</span>
                </div>
                <div className={styles.headTools}>
                    <SectionPlay
                        onPlay={(type) =>
                            player.addToQueueByFetch(
                                serverId,
                                albums.map((album) => album.id),
                                LibraryItem.ALBUM,
                                type,
                            )
                        }
                    />
                    <Link className={tokens.pill} to={discographyLink}>
                        See all
                    </Link>
                </div>
            </div>
            <div className={styles.grid} ref={ref}>
                {shown.map((album) => (
                    <AlbumCard album={album} key={album.id} routeId={routeId} />
                ))}
            </div>
            {!searching && albums.length > columns * rows && (
                <button
                    className={clsx(tokens.pill, styles.moreToggle)}
                    onClick={() => setOpen((value) => !value)}
                    type="button"
                >
                    {open ? 'Show less' : `Show all ${albums.length}`}
                </button>
            )}
        </section>
    );
};

const GroupingMenu = () => {
    const { t } = useTranslation();
    const groupingType = useAppStore((state) => state.albumArtistDetailSort.groupingType);
    const setGroupingType = useAppStore((state) => state.actions.setAlbumArtistDetailGroupingType);
    return (
        <DropdownMenu position="bottom-end">
            <DropdownMenu.Target>
                <button
                    aria-label="How to group the releases"
                    className={tokens.iconButton}
                    title="Grouping"
                    type="button"
                >
                    <Icon icon="settings" size="md" />
                </button>
            </DropdownMenu.Target>
            <DropdownMenu.Dropdown>
                <DropdownMenu.Item
                    isSelected={groupingType === 'all'}
                    onClick={() => setGroupingType('all')}
                >
                    {t('page.albumArtistDetail.groupingTypeAll')}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                    isSelected={groupingType === 'primary'}
                    onClick={() => setGroupingType('primary')}
                >
                    {t('page.albumArtistDetail.groupingTypePrimary')}
                </DropdownMenu.Item>
            </DropdownMenu.Dropdown>
        </DropdownMenu>
    );
};

// ---- the releases: search, sort and grouping on one line, then a section for each kind of release ----
export const SailArtistReleases = ({
    albumsQuery,
    discographyLink,
    routeId,
}: {
    albumsQuery: UseSuspenseQueryResult<AlbumListResponse, Error>;
    discographyLink: string;
    routeId: string;
}) => {
    const [search, setSearch] = useState('');
    const [debouncedSearch] = useDebouncedValue(search, 300);
    const sort = useAppStore((state) => state.albumArtistDetailSort);
    const setSort = useAppStore((state) => state.actions.setAlbumArtistDetailSort);

    const albums = useMemo(() => albumsQuery.data?.items ?? [], [albumsQuery.data?.items]);
    const filtered = useMemo(
        () =>
            sortAlbumList(
                searchLibraryItems(albums, debouncedSearch, LibraryItem.ALBUM),
                sort.sortBy,
                sort.sortOrder,
            ),
        [albums, debouncedSearch, sort.sortBy, sort.sortOrder],
    );
    const { releaseTypeEntries } = useArtistAlbumsGrouped(filtered, routeId);

    // the "search this list" shortcut finds releases here, as on the old page
    const binding = useSettingsStore((state) => state.hotkeys.bindings.localSearch);
    const searchRef = useRef<HTMLInputElement>(null);
    useHotkeys([[binding.hotkey, () => searchRef.current?.focus()]]);

    if (!albums.length) return null;

    const sortLabel =
        CLIENT_SIDE_ALBUM_FILTERS.find((filter) => filter.value === sort.sortBy)?.name || 'Sort';
    const ascending = sort.sortOrder === SortOrder.ASC;

    return (
        <div className={styles.releases}>
            <div className={styles.releaseBar}>
                <span className={styles.note}>{plural(albums.length, 'release')}</span>
                <div className={styles.barTools}>
                    <SearchPill
                        label="Search releases"
                        onChange={setSearch}
                        ref={searchRef}
                        value={search}
                    />
                    <ListSortByDropdownControlled
                        filters={CLIENT_SIDE_ALBUM_FILTERS}
                        itemType={LibraryItem.ALBUM}
                        setSortBy={(value) => setSort(value as AlbumListSort, sort.sortOrder)}
                        sortBy={sort.sortBy}
                        target={
                            <button className={tokens.pill} title="Sort by" type="button">
                                <Icon icon="sort" size="sm" />
                                {sortLabel}
                            </button>
                        }
                    />
                    <button
                        aria-label={ascending ? 'Ascending order' : 'Descending order'}
                        className={tokens.iconButton}
                        onClick={() =>
                            setSort(sort.sortBy, ascending ? SortOrder.DESC : SortOrder.ASC)
                        }
                        title={ascending ? 'Ascending order' : 'Descending order'}
                        type="button"
                    >
                        <Icon icon={ascending ? 'sortAsc' : 'sortDesc'} size="md" />
                    </button>
                    <GroupingMenu />
                </div>
            </div>
            {releaseTypeEntries.length ? (
                releaseTypeEntries.map((entry, i) => (
                    <ReleaseGroup
                        albums={entry.albums}
                        discographyLink={discographyLink}
                        key={entry.releaseType}
                        routeId={routeId}
                        rows={i === 0 ? 2 : 1}
                        searching={!!debouncedSearch}
                        title={entry.displayName}
                    />
                ))
            ) : (
                <p className={styles.note}>
                    {debouncedSearch
                        ? 'No releases match your search.'
                        : 'Their releases are hidden by your release type settings.'}
                </p>
            )}
        </div>
    );
};
