import { useId } from 'react';
import { useLocation, useParams } from 'react-router';

import {
    SailSearchHeader,
    searchListKey,
} from '/@/renderer/features/search/components/sail-search-header';
import { SearchContent } from '/@/renderer/features/search/components/search-content';
import { SearchHeader } from '/@/renderer/features/search/components/search-header';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { SailListFrame, useListDisplay } from '/@/renderer/features/shared/sail/sail-list';
import { useIsSailPhone } from '/@/renderer/features/shared/sail/use-sail-desktop';
import { LibraryItem } from '/@/shared/types/domain-types';

const SearchRoute = () => {
    const { state: locationState } = useLocation();
    const localNavigationId = useId();
    const navigationId = locationState?.navigationId || localNavigationId;
    const { itemType } = useParams() as { itemType: string };
    // (0.17) Sail on a phone: a Sail title, tabs and search box over the same results
    const sailPhone = useIsSailPhone();
    const display = useListDisplay(searchListKey(itemType as LibraryItem));

    if (sailPhone) {
        return (
            <AnimatedPage key={`search-${navigationId}`}>
                <SailListFrame
                    display={display}
                    header={<SailSearchHeader navigationId={navigationId} />}
                >
                    <SearchContent key={`page-${itemType}`} />
                </SailListFrame>
            </AnimatedPage>
        );
    }

    return (
        <AnimatedPage key={`search-${navigationId}`}>
            <SearchHeader navigationId={navigationId} />
            <SearchContent key={`page-${itemType}`} />
        </AnimatedPage>
    );
};

const SearchRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <SearchRoute />
        </PageErrorBoundary>
    );
};

export default SearchRouteWithBoundary;
