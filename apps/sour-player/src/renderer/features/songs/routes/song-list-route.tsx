import { useMemo, useState } from 'react';
import { useParams } from 'react-router';

import { ListContext } from '/@/renderer/context/list-context';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { ListWithSidebarContainer } from '/@/renderer/features/shared/components/list-with-sidebar-container';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { SailListFrame, useListDisplay } from '/@/renderer/features/shared/sail/sail-list';
import { useIsSailDesktop } from '/@/renderer/features/shared/sail/use-sail-desktop';
import { SongListContent } from '/@/renderer/features/songs/components/song-list-content';
import { SongListHeader } from '/@/renderer/features/songs/components/song-list-header';
import { SailSongListHeader } from '/@/renderer/features/songs/sail/sail-song-list-header';
import { usePageSidebar } from '/@/renderer/store/app.store';
import { SongListQuery } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const getPageKey = (options: { albumArtistId?: string }) => {
    if (options.albumArtistId) {
        return ItemListKey.ALBUM_ARTIST_SONG;
    }

    return ItemListKey.SONG;
};

const SongListRoute = () => {
    const { albumArtistId } = useParams();
    const pageKey = getPageKey({ albumArtistId });

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);
    const [isSidebarOpen, setIsSidebarOpen] = usePageSidebar(pageKey);
    // (0.17) Sail on computers: a Sail title and row of pills; the filters open in a drawer instead of the
    // column on the left (which stays closed here)
    const sail = useIsSailDesktop();
    const display = useListDisplay(ItemListKey.SONG);

    const customFilters: Partial<SongListQuery> = useMemo(() => {
        if (albumArtistId) {
            return {
                artistIds: [albumArtistId],
            };
        }

        return {};
    }, [albumArtistId]);

    const providerValue = useMemo(() => {
        return {
            customFilters,
            id: albumArtistId,
            isSidebarOpen: sail ? false : isSidebarOpen,
            itemCount,
            pageKey,
            setIsSidebarOpen,
            setItemCount,
        };
    }, [albumArtistId, customFilters, isSidebarOpen, itemCount, pageKey, setIsSidebarOpen, sail]);

    if (sail) {
        return (
            <AnimatedPage>
                <ListContext.Provider value={providerValue}>
                    <SailListFrame display={display} header={<SailSongListHeader />}>
                        <ListWithSidebarContainer>
                            <SongListContent />
                        </ListWithSidebarContainer>
                    </SailListFrame>
                </ListContext.Provider>
            </AnimatedPage>
        );
    }

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                <SongListHeader />
                <ListWithSidebarContainer>
                    <SongListContent />
                </ListWithSidebarContainer>
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const SongListRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <SongListRoute />
        </PageErrorBoundary>
    );
};

export default SongListRouteWithBoundary;
