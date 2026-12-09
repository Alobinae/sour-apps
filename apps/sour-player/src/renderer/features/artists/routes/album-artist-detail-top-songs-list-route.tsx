import { useSuspenseQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { playSongFromItemListControl } from '/@/renderer/components/item-list/helpers/play-row-from-list';
import { useItemListColumnReorder } from '/@/renderer/components/item-list/helpers/use-item-list-column-reorder';
import { useItemListColumnResize } from '/@/renderer/components/item-list/helpers/use-item-list-column-resize';
import { ItemTableList } from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { ItemTableListColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { ListContext } from '/@/renderer/context/list-context';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { AlbumArtistDetailTopSongsListHeader } from '/@/renderer/features/artists/components/album-artist-detail-top-songs-list-header';
import { plural, useSailArtist } from '/@/renderer/features/artists/sail/sail-artist-bits';
import {
    SailSongsPlay,
    SailSubPageHead,
} from '/@/renderer/features/artists/sail/sail-artist-sub-page';
import sail from '/@/renderer/features/artists/sail/sail-artist.module.css';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { usePlayerSong } from '/@/renderer/store';
import { useCurrentServer } from '/@/renderer/store/auth.store';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const AlbumArtistDetailTopSongsListRoute = () => {
    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };
    const routeId = (artistId || albumArtistId) as string;
    const server = useCurrentServer();
    const pageKey = LibraryItem.SONG;
    const { t } = useTranslation();
    // 0.17: in the Sail look the page gets a Sail title, a back pill and pill buttons
    const isSail = useSailArtist();

    const [topSongsQueryType] = useLocalStorage<'community' | 'personal'>({
        defaultValue: 'community',
        key: 'album-artist-top-songs-query-type',
    });

    const detailQuery = useSuspenseQuery(
        artistsQueries.albumArtistDetail({
            query: { id: routeId },
            serverId: server?.id,
        }),
    );

    const topSongsQuery = useSuspenseQuery(
        artistsQueries.topSongs({
            query: {
                artist: detailQuery?.data?.name || '',
                artistId: routeId,
                type: topSongsQueryType,
            },
            serverId: server?.id,
        }),
    );

    const itemCount = topSongsQuery?.data?.items?.length || 0;
    const songs = useMemo(() => topSongsQuery?.data?.items || [], [topSongsQuery?.data?.items]);

    const tableConfig = useSettingsStore((state) => state.lists[ItemListKey.SONG]?.table);
    const currentSong = usePlayerSong();
    const player = usePlayer();

    const columns = useMemo(() => {
        return tableConfig?.columns || [];
    }, [tableConfig?.columns]);

    const { handleColumnReordered } = useItemListColumnReorder({
        itemListKey: ItemListKey.SONG,
    });

    const { handleColumnResized } = useItemListColumnResize({
        itemListKey: ItemListKey.SONG,
    });

    const overrideControls: Partial<ItemControls> = useMemo(() => {
        return {
            onDoubleClick: ({ index, internalState, item, meta }) => {
                if (!item) {
                    return;
                }

                playSongFromItemListControl({
                    index,
                    internalState,
                    item: item as Song,
                    meta,
                    player,
                });
            },
        };
    }, [player]);

    const providerValue = useMemo(() => {
        return {
            id: routeId,
            pageKey,
        };
    }, [routeId, pageKey]);

    const currentSongId = currentSong?.id;

    const header = isSail ? (
        <SailSubPageHead
            actions={<SailSongsPlay songs={songs} />}
            note={plural(itemCount, 'song')}
            title={t('page.albumArtistDetail.topSongs')}
        />
    ) : (
        <AlbumArtistDetailTopSongsListHeader
            data={songs}
            itemCount={itemCount}
            title={detailQuery?.data?.name || 'Unknown'}
        />
    );

    if (!tableConfig || columns.length === 0) {
        return (
            <AnimatedPage>
                <ListContext.Provider value={providerValue}>{header}</ListContext.Provider>
            </AnimatedPage>
        );
    }

    const table = (
        <ItemTableList
            activeRowId={currentSongId}
            autoFitColumns={tableConfig.autoFitColumns}
            CellComponent={ItemTableListColumn}
            columns={columns}
            data={songs}
            enableAlternateRowColors={tableConfig.enableAlternateRowColors}
            enableDrag
            enableExpansion={false}
            enableHeader={tableConfig.enableHeader}
            enableHorizontalBorders={tableConfig.enableHorizontalBorders}
            enableRowHoverHighlight={tableConfig.enableRowHoverHighlight}
            enableSelection
            enableSelectionDialog={false}
            enableVerticalBorders={tableConfig.enableVerticalBorders}
            itemType={LibraryItem.SONG}
            onColumnReordered={handleColumnReordered}
            onColumnResized={handleColumnResized}
            overrideControls={overrideControls}
            size={tableConfig.size}
        />
    );

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                {header}
                {isSail ? <div className={sail.subTable}>{table}</div> : table}
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const AlbumArtistDetailTopSongsListRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <AlbumArtistDetailTopSongsListRoute />
        </PageErrorBoundary>
    );
};

export default AlbumArtistDetailTopSongsListRouteWithBoundary;
