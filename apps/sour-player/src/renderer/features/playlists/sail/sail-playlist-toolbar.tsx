import type { ReactNode } from 'react';

import clsx from 'clsx';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './sail-playlist-detail.module.css';

import {
    ALBUM_TABLE_COLUMNS,
    PLAYLIST_SONG_TABLE_COLUMNS,
    SONG_TABLE_COLUMNS,
} from '/@/renderer/components/item-list/item-table-list/default-columns';
import { useListContext } from '/@/renderer/context/list-context';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import {
    PlaylistSongListFiltersModal,
    SaveAndReplaceButton,
} from '/@/renderer/features/playlists/components/playlist-detail-song-list-header-filters';
import {
    ListConfigMenu,
    SONG_DISPLAY_TYPES,
} from '/@/renderer/features/shared/components/list-config-menu';
import { ListDisplayTypeToggleButton } from '/@/renderer/features/shared/components/list-display-type-toggle-button';
import { ListRefreshButton } from '/@/renderer/features/shared/components/list-refresh-button';
import { ListSortByDropdown } from '/@/renderer/features/shared/components/list-sort-by-dropdown';
import { ListSortOrderToggleButton } from '/@/renderer/features/shared/components/list-sort-order-toggle-button';
import { SailFind } from '/@/renderer/features/shared/sail-detail/sail-detail';
import { PlaylistTarget, usePlaylistTarget, useSettingsStoreActions } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { LibraryItem, Song, SongListSort, SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

interface SailPlaylistToolbarProps {
    // the top is slim now (hidden, scrolled down or editing)
    collapsed: boolean;
    // a smart playlist's "Save as" / "Save and replace" while its rules are edited
    editActions?: ReactNode;
    isSmartPlaylist: boolean;
    // keep the top slim, or show the big cover
    onToggleCollapsed: () => void;
}

// (0.17) The bar between a Sail playlist's top and its songs: search, songs or albums, sort, filters,
// refresh, how the list looks; and while editing, saving or cancelling. The same controls as the older
// page's bar (playlist-detail-song-list-header-filters.tsx), laid out the Sail way.
export const SailPlaylistToolbar = ({
    collapsed,
    editActions,
    isSmartPlaylist,
    onToggleCollapsed,
}: SailPlaylistToolbarProps) => {
    const { t } = useTranslation();
    const { listData, listKey: listKeyFromContext, mode, setMode } = useListContext();
    const playlistTarget = usePlaylistTarget();
    const { setPlaylistBehavior } = useSettingsStoreActions();

    const listKey =
        listKeyFromContext ??
        (playlistTarget === PlaylistTarget.ALBUM
            ? ItemListKey.PLAYLIST_ALBUM
            : ItemListKey.PLAYLIST_SONG);
    const isAlbumMode = listKey === ItemListKey.PLAYLIST_ALBUM;
    const isEditMode = mode === 'edit';

    const songIds = useMemo(() => ((listData ?? []) as Song[]).map((song) => song.id), [listData]);

    return (
        <div className={styles.toolbar}>
            <SailFind placeholder="Find in this playlist" />
            <div aria-label="Show" className={styles.tabs} role="tablist">
                <button
                    aria-selected={!isAlbumMode}
                    className={clsx(styles.tab, !isAlbumMode && styles.tabOn)}
                    disabled={isEditMode}
                    onClick={() => setPlaylistBehavior(PlaylistTarget.TRACK)}
                    role="tab"
                    type="button"
                >
                    Songs
                </button>
                <button
                    aria-selected={isAlbumMode}
                    className={clsx(styles.tab, isAlbumMode && styles.tabOn)}
                    disabled={isEditMode}
                    onClick={() => setPlaylistBehavior(PlaylistTarget.ALBUM)}
                    role="tab"
                    type="button"
                >
                    Albums
                </button>
            </div>
            <div className={styles.tools}>
                <ListSortByDropdown
                    defaultSortByValue={SongListSort.ID}
                    disabled={isEditMode}
                    itemType={LibraryItem.PLAYLIST_SONG}
                    listKey={ItemListKey.PLAYLIST_SONG}
                />
                <ListSortOrderToggleButton
                    defaultSortOrder={SortOrder.ASC}
                    disabled={isEditMode}
                    listKey={ItemListKey.PLAYLIST_SONG}
                />
                <PlaylistSongListFiltersModal />
                <ListRefreshButton disabled={isEditMode} listKey={listKey} />
                <ListDisplayTypeToggleButton enableDetail={isAlbumMode} listKey={listKey} />
                {isAlbumMode ? (
                    <ListConfigMenu
                        detailConfig={{
                            optionsConfig: {
                                autoFitColumns: { hidden: true },
                            },
                            tableColumnsData: SONG_TABLE_COLUMNS,
                            tableKey: 'detail',
                        }}
                        listKey={listKey}
                        tableColumnsData={ALBUM_TABLE_COLUMNS}
                    />
                ) : (
                    <ListConfigMenu
                        displayTypes={SONG_DISPLAY_TYPES}
                        listKey={listKey}
                        tableColumnsData={PLAYLIST_SONG_TABLE_COLUMNS}
                    />
                )}
                <ActionIcon
                    disabled={isEditMode}
                    icon={collapsed ? 'arrowDownS' : 'arrowUpS'}
                    iconProps={{ size: 'xl' }}
                    onClick={onToggleCollapsed}
                    tooltip={{
                        label: collapsed ? 'Show the big cover' : 'Keep the top small',
                    }}
                    variant="subtle"
                />
            </div>
            {isEditMode && (
                <div className={styles.editing}>
                    <span className={styles.editingNote}>
                        {isSmartPlaylist
                            ? 'Change the rules below, then save.'
                            : 'Drag songs into the order you want, then save.'}
                    </span>
                    {isSmartPlaylist ? (
                        editActions
                    ) : (
                        <SaveAndReplaceButton mode={mode} songIds={songIds} />
                    )}
                    <button className={tokens.pill} onClick={() => setMode?.('view')} type="button">
                        {t('common.cancel')}
                    </button>
                </div>
            )}
        </div>
    );
};
