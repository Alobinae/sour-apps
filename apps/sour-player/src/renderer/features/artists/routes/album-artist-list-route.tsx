import { useMemo, useState } from 'react';

import { ListContext } from '/@/renderer/context/list-context';
import { AlbumArtistListContent } from '/@/renderer/features/artists/components/album-artist-list-content';
import { AlbumArtistListHeader } from '/@/renderer/features/artists/components/album-artist-list-header';
import { SailAlbumArtistListHeader } from '/@/renderer/features/artists/sail/sail-artist-list-header';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { SailListFrame, useListDisplay } from '/@/renderer/features/shared/sail/sail-list';
import { ItemListKey } from '/@/shared/types/types';

const AlbumArtistListRoute = () => {
    const pageKey = ItemListKey.ALBUM_ARTIST;

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);
    // (0.17) Sail (computers and phones): a Sail title and one row of pills over the same list
    const sail = useIsSail();
    const display = useListDisplay(pageKey);

    const providerValue = useMemo(() => {
        return {
            id: undefined,
            itemCount,
            pageKey,
            setItemCount,
        };
    }, [itemCount, pageKey, setItemCount]);

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                {sail ? (
                    <SailListFrame display={display} header={<SailAlbumArtistListHeader />}>
                        <AlbumArtistListContent />
                    </SailListFrame>
                ) : (
                    <>
                        <AlbumArtistListHeader />
                        <AlbumArtistListContent />
                    </>
                )}
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const AlbumArtistListRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <AlbumArtistListRoute />
        </PageErrorBoundary>
    );
};

export default AlbumArtistListRouteWithBoundary;
