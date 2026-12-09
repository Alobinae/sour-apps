import { useMemo, useState } from 'react';

import { ListContext } from '/@/renderer/context/list-context';
import { ArtistListContent } from '/@/renderer/features/artists/components/artist-list-content';
import { ArtistListHeader } from '/@/renderer/features/artists/components/artist-list-header';
import { SailArtistListHeader } from '/@/renderer/features/artists/sail/sail-artist-list-header';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { SailListFrame, useListDisplay } from '/@/renderer/features/shared/sail/sail-list';
import { useIsSailDesktop } from '/@/renderer/features/shared/sail/use-sail-desktop';
import { ItemListKey } from '/@/shared/types/types';

const ArtistListRoute = () => {
    const pageKey = ItemListKey.ARTIST;

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);
    // (0.17) Sail on computers: a Sail title and one row of pills over the same list
    const sail = useIsSailDesktop();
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
                    <SailListFrame display={display} header={<SailArtistListHeader />}>
                        <ArtistListContent />
                    </SailListFrame>
                ) : (
                    <>
                        <ArtistListHeader />
                        <ArtistListContent />
                    </>
                )}
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const ArtistListRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <ArtistListRoute />
        </PageErrorBoundary>
    );
};

export default ArtistListRouteWithBoundary;
