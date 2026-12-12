import { useTranslation } from 'react-i18next';

import { useIsFetchingItemListCount } from '/@/renderer/components/item-list/helpers/use-is-fetching-item-list';
import { PLAYLIST_TABLE_COLUMNS } from '/@/renderer/components/item-list/item-table-list/default-columns';
import { useListContext } from '/@/renderer/context/list-context';
import { openCreatePlaylistModal } from '/@/renderer/features/playlists/components/create-playlist-form';
import { usePlaylistListFilters } from '/@/renderer/features/playlists/hooks/use-playlist-list-filters';
import {
    SailCount,
    SailListTitle,
    SailPill,
    SailPlayPills,
    SailRefresh,
    SailSearch,
    SailSort,
    SailToolbar,
    SailViewOptions,
    SailViewSwitch,
} from '/@/renderer/features/shared/sail/sail-list';
import { useCurrentServer } from '/@/renderer/store';
import { LibraryItem, PlaylistListSort, SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

// (0.17) Playlists in the Sail look: the old playlist-list-header.tsx as a Sail title and one row of pills
// (with New playlist at the end).
// banners: the computer page, which has one view only (the banner list), so no view switch and no table settings
export const SailPlaylistListHeader = ({ banners }: { banners?: boolean }) => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const { itemCount } = useListContext();
    const { query } = usePlaylistListFilters();
    const counting = useIsFetchingItemListCount({ itemType: LibraryItem.PLAYLIST });
    return (
        <>
            <SailListTitle
                actions={<SailPlayPills itemType={LibraryItem.PLAYLIST} listQuery={query} />}
                note={<SailCount count={itemCount} loading={counting} word="playlist" />}
                title={t('page.sidebar.playlists')}
            />
            <SailToolbar
                end={
                    <>
                        <SailPill icon="plus" onClick={(e) => openCreatePlaylistModal(server, e)}>
                            New playlist
                        </SailPill>
                        <SailRefresh listKey={ItemListKey.PLAYLIST} />
                        {!banners && (
                            <SailViewOptions
                                listKey={ItemListKey.PLAYLIST}
                                tableColumnsData={PLAYLIST_TABLE_COLUMNS}
                            />
                        )}
                    </>
                }
            >
                <SailSort
                    defaultOrder={SortOrder.ASC}
                    defaultSortBy={PlaylistListSort.NAME}
                    itemType={LibraryItem.PLAYLIST}
                    listKey={ItemListKey.PLAYLIST}
                />
                {!banners && <SailViewSwitch listKey={ItemListKey.PLAYLIST} />}
                <SailSearch placeholder="Search playlists" />
            </SailToolbar>
        </>
    );
};
