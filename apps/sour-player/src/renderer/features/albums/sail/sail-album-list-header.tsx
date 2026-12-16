import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useIsFetchingItemListCount } from '/@/renderer/components/item-list/helpers/use-is-fetching-item-list';
import {
    ALBUM_TABLE_COLUMNS,
    SONG_TABLE_COLUMNS,
} from '/@/renderer/components/item-list/item-table-list/default-columns';
import { useListContext } from '/@/renderer/context/list-context';
import { useAlbumListFilters } from '/@/renderer/features/albums/hooks/use-album-list-filters';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { SailFilters } from '/@/renderer/features/shared/sail/sail-filters';
import {
    SailCount,
    SailListTitle,
    SailPlayPills,
    SailRefresh,
    SailSearch,
    SailSort,
    SailTab,
    SailToolbar,
    SailViewOptions,
    SailViewSwitch,
} from '/@/renderer/features/shared/sail/sail-list';
import { useCurrentServerId } from '/@/renderer/store';
import { AlbumListSort, LibraryItem, SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

// (0.17) Library > Albums in the Sail look: the title, a count and Play / Shuffle, then one row of pills.
// The same filters, sorts, views and settings as the old header (album-list-header.tsx).
export const SailAlbumListHeader = ({
    onTab,
    tab,
    tabs,
}: {
    onTab?: (value: string) => void;
    tab?: string;
    tabs?: SailTab[];
}) => {
    const { t } = useTranslation();
    const { customFilters, itemCount, pageKey } = useListContext();
    const listKey = pageKey as ItemListKey;
    const { query } = useAlbumListFilters(listKey);
    const counting = useIsFetchingItemListCount({ itemType: LibraryItem.ALBUM });
    const listQuery = { ...query, ...(customFilters ?? {}) };

    return (
        <>
            <SailListTitle
                actions={<SailPlayPills itemType={LibraryItem.ALBUM} listQuery={listQuery} />}
                note={<SailCount count={itemCount} loading={counting} word="album" />}
                onTab={onTab}
                tab={tab}
                tabs={tabs}
                title={
                    pageKey === ItemListKey.ALBUM_ARTIST_ALBUM ? (
                        <ArtistName />
                    ) : (
                        t('page.sidebar.albums')
                    )
                }
            />
            <SailToolbar
                end={
                    <>
                        <SailRefresh listKey={listKey} />
                        <SailViewOptions
                            detailConfig={{
                                optionsConfig: {
                                    autoFitColumns: { hidden: true },
                                },
                                tableColumnsData: SONG_TABLE_COLUMNS,
                                tableKey: 'detail',
                            }}
                            listKey={ItemListKey.ALBUM}
                            tableColumnsData={ALBUM_TABLE_COLUMNS}
                        />
                    </>
                }
            >
                <SailSort
                    defaultOrder={SortOrder.ASC}
                    defaultSortBy={AlbumListSort.NAME}
                    itemType={LibraryItem.ALBUM}
                    listKey={listKey}
                />
                <SailViewSwitch details listKey={ItemListKey.ALBUM} />
                <SailSearch placeholder="Search albums" />
                <SailFilters itemType={LibraryItem.ALBUM} />
            </SailToolbar>
        </>
    );
};

// an artist's albums: the artist's name as the title
const ArtistName = () => {
    const serverId = useCurrentServerId();
    const { id } = useListContext();
    const { data } = useQuery({
        ...artistsQueries.albumArtistDetail({ query: { id: id! }, serverId }),
        enabled: !!id,
    });
    return <>{data?.name || '—'}</>;
};
