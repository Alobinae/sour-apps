import { useMemo, useState } from 'react';
import { useParams } from 'react-router';

import { ListContext } from '/@/renderer/context/list-context';
import { PlaylistListContent } from '/@/renderer/features/playlists/components/playlist-list-content';
import { PlaylistListHeader } from '/@/renderer/features/playlists/components/playlist-list-header';
import { SailPlaylistListHeader } from '/@/renderer/features/playlists/sail/sail-playlist-list-header';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { SailListFrame, useListDisplay } from '/@/renderer/features/shared/sail/sail-list';
import { useIsSailDesktop } from '/@/renderer/features/shared/sail/use-sail-desktop';
import { ItemListKey } from '/@/shared/types/types';

const PlaylistListRoute = () => {
    const { playlistId } = useParams();
    const pageKey = ItemListKey.PLAYLIST;

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);
    // (0.17) Sail on computers: a Sail title and one row of pills over the same list
    const sail = useIsSailDesktop();
    const display = useListDisplay(pageKey);

    const providerValue = useMemo(() => {
        return {
            id: playlistId,
            itemCount,
            pageKey,
            setItemCount,
        };
    }, [playlistId, itemCount, pageKey, setItemCount]);

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                {sail ? (
                    <SailListFrame display={display} header={<SailPlaylistListHeader />}>
                        <PlaylistListContent />
                    </SailListFrame>
                ) : (
                    <>
                        <PlaylistListHeader />
                        <PlaylistListContent />
                    </>
                )}
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const PlaylistListRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <PlaylistListRoute />
        </PageErrorBoundary>
    );
};

export default PlaylistListRouteWithBoundary;
