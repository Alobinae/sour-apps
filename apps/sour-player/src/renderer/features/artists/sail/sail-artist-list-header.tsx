import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useIsFetchingItemListCount } from '/@/renderer/components/item-list/helpers/use-is-fetching-item-list';
import { ALBUM_ARTIST_TABLE_COLUMNS } from '/@/renderer/components/item-list/item-table-list/default-columns';
import { useListContext } from '/@/renderer/context/list-context';
import { useAlbumArtistListFilters } from '/@/renderer/features/artists/hooks/use-album-artist-list-filters';
import { useArtistListFilters } from '/@/renderer/features/artists/hooks/use-artist-list-filters';
import { sharedQueries } from '/@/renderer/features/shared/api/shared-api';
import { useSelectFilter } from '/@/renderer/features/shared/hooks/use-select-filter';
import {
    SailCount,
    SailListTitle,
    SailMenuPill,
    SailPlayPills,
    SailRefresh,
    SailSearch,
    SailSort,
    SailToolbar,
    SailViewOptions,
    SailViewSwitch,
} from '/@/renderer/features/shared/sail/sail-list';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { useCurrentServer } from '/@/renderer/store';
import {
    AlbumArtistListSort,
    ArtistListSort,
    LibraryItem,
    SortOrder,
} from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

// (0.17) Library > Artists (the album artists) in the Sail look: the same sorts, views and settings as the old
// header (album-artist-list-header.tsx), as a Sail title and one row of pills.
export const SailAlbumArtistListHeader = () => {
    const { t } = useTranslation();
    const { itemCount } = useListContext();
    const { query } = useAlbumArtistListFilters();
    const counting = useIsFetchingItemListCount({ itemType: LibraryItem.ALBUM_ARTIST });
    return (
        <>
            <SailListTitle
                actions={<SailPlayPills itemType={LibraryItem.ALBUM_ARTIST} listQuery={query} />}
                note={<SailCount count={itemCount} loading={counting} word="artist" />}
                title={t('page.sidebar.artists')}
            />
            <SailToolbar
                end={
                    <>
                        <SailRefresh listKey={ItemListKey.ALBUM_ARTIST} />
                        <SailViewOptions
                            listKey={ItemListKey.ALBUM_ARTIST}
                            tableColumnsData={ALBUM_ARTIST_TABLE_COLUMNS}
                        />
                    </>
                }
            >
                <SailSort
                    defaultOrder={SortOrder.ASC}
                    defaultSortBy={AlbumArtistListSort.NAME}
                    itemType={LibraryItem.ALBUM_ARTIST}
                    listKey={ItemListKey.ALBUM_ARTIST}
                />
                <SailViewSwitch listKey={ItemListKey.ALBUM_ARTIST} />
                <SailSearch placeholder="Search artists" />
            </SailToolbar>
        </>
    );
};

// every artist (with the role filter: composers, producers...), the old artist-list-header.tsx in Sail
export const SailArtistListHeader = () => {
    const { itemCount } = useListContext();
    const { query } = useArtistListFilters();
    const counting = useIsFetchingItemListCount({ itemType: LibraryItem.ARTIST });
    return (
        <>
            <SailListTitle
                actions={<SailPlayPills itemType={LibraryItem.ARTIST} listQuery={query} />}
                note={<SailCount count={itemCount} loading={counting} word="artist" />}
                title="All artists"
            />
            <SailToolbar
                end={
                    <>
                        <SailRefresh listKey={ItemListKey.ARTIST} />
                        <SailViewOptions
                            listKey={ItemListKey.ARTIST}
                            tableColumnsData={ALBUM_ARTIST_TABLE_COLUMNS}
                        />
                    </>
                }
            >
                <SailSort
                    defaultOrder={SortOrder.ASC}
                    defaultSortBy={ArtistListSort.NAME}
                    itemType={LibraryItem.ARTIST}
                    listKey={ItemListKey.ARTIST}
                />
                <SailViewSwitch listKey={ItemListKey.ARTIST} />
                <SailSearch placeholder="Search artists" />
                <RolePill />
            </SailToolbar>
        </>
    );
};

// which artists: everyone, or only those with a role (the old role filter)
const RolePill = () => {
    const server = useCurrentServer();
    const roles = useQuery(sharedQueries.roles({ query: {}, serverId: server.id }));
    const { setValue, value } = useSelectFilter(FILTER_KEYS.ARTIST.ROLE, '', ItemListKey.ARTIST);
    // the server's own "all artists" choice is left out: 'All roles' stands for it
    const named = (roles.data ?? [])
        .map((role) => (typeof role === 'string' ? { label: role, value: role } : role))
        .filter((role) => role.value !== '');
    // no roles on this server: no pill (unless a role from another server is still picked, so it can be cleared)
    if (!roles.data || (!named.length && !value)) return null;
    const options = [{ label: 'All roles', value: '' }, ...named];
    return (
        <SailMenuPill
            icon="user"
            label="Role"
            onPick={setValue}
            options={options}
            value={value ?? ''}
        />
    );
};
