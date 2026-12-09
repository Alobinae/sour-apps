import { useQuery } from '@tanstack/react-query';

import { useIsFetchingItemListCount } from '/@/renderer/components/item-list/helpers/use-is-fetching-item-list';
import { SONG_TABLE_COLUMNS } from '/@/renderer/components/item-list/item-table-list/default-columns';
import { useListContext } from '/@/renderer/context/list-context';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { SONG_DISPLAY_TYPES } from '/@/renderer/features/shared/components/list-config-menu';
import { SailFilters } from '/@/renderer/features/shared/sail/sail-filters';
import {
    SailCount,
    SailListTitle,
    SailPlayPills,
    SailRefresh,
    SailSearch,
    SailSort,
    SailToolbar,
    SailViewOptions,
    SailViewSwitch,
} from '/@/renderer/features/shared/sail/sail-list';
import { useSongListFilters } from '/@/renderer/features/songs/hooks/use-song-list-filters';
import { useCurrentServerId } from '/@/renderer/store';
import { LibraryItem, SongListSort, SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

// (0.17) Library > Songs in the Sail look: the top of the page (the old song-list-header.tsx as a Sail title
// and one row of pills). The song list under it is the songs table.
export const SailSongListHeader = () => {
    const { customFilters, itemCount, pageKey } = useListContext();
    const listKey = pageKey as ItemListKey;
    const { query } = useSongListFilters(listKey);
    const counting = useIsFetchingItemListCount({ itemType: LibraryItem.SONG });
    const listQuery = { ...query, ...(customFilters ?? {}) };

    return (
        <>
            <SailListTitle
                actions={<SailPlayPills itemType={LibraryItem.SONG} listQuery={listQuery} />}
                note={<SailCount count={itemCount} loading={counting} word="song" />}
                title={pageKey === ItemListKey.ALBUM_ARTIST_SONG ? <ArtistName /> : 'Songs'}
            />
            <SailToolbar
                end={
                    <>
                        <SailRefresh listKey={listKey} />
                        <SailViewOptions
                            displayTypes={SONG_DISPLAY_TYPES}
                            listKey={ItemListKey.SONG}
                            tableColumnsData={SONG_TABLE_COLUMNS}
                        />
                    </>
                }
            >
                <SailSort
                    defaultOrder={SortOrder.ASC}
                    defaultSortBy={SongListSort.NAME}
                    itemType={LibraryItem.SONG}
                    listKey={listKey}
                />
                <SailViewSwitch listKey={ItemListKey.SONG} />
                <SailSearch placeholder="Search songs" />
                <SailFilters itemType={LibraryItem.SONG} />
            </SailToolbar>
        </>
    );
};

// an artist's songs: the artist's name as the title
const ArtistName = () => {
    const serverId = useCurrentServerId();
    const { id } = useListContext();
    const { data } = useQuery({
        ...artistsQueries.albumArtistDetail({ query: { id: id! }, serverId }),
        enabled: !!id,
    });
    return <>{data?.name || '—'}</>;
};
