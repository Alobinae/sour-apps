import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { ListContext } from '/@/renderer/context/list-context';
import { FavoritesContent } from '/@/renderer/features/favorites/components/favorites-content';
import { FavoritesHeader } from '/@/renderer/features/favorites/components/favorites-header';
import { SailFavorites } from '/@/renderer/features/favorites/sail/sail-favorites';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { FavoritesThemed } from '/@/renderer/features/sour/components/playlist-theme';
import { HeartedVersions } from '/@/renderer/features/sour/versions/version-picker';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const FavoritesRoute = () => {
    const [searchParams] = useSearchParams();
    const itemType = (searchParams.get('type') as LibraryItem) || LibraryItem.SONG;

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);

    const getPageKey = (type: LibraryItem): ItemListKey => {
        switch (type) {
            case LibraryItem.ALBUM:
                return ItemListKey.ALBUM;
            case LibraryItem.ALBUM_ARTIST:
                return ItemListKey.ALBUM_ARTIST;
            case LibraryItem.SONG:
                return ItemListKey.SONG;
            default:
                return ItemListKey.SONG;
        }
    };

    const pageKey = useMemo(() => getPageKey(itemType), [itemType]);

    const customFilters = useMemo(() => {
        switch (itemType) {
            case LibraryItem.ALBUM:
                return { favorite: true };
            case LibraryItem.ALBUM_ARTIST:
                return { favorite: true };
            case LibraryItem.SONG:
                return { favorite: true };
            default:
                return {};
        }
    }, [itemType]);

    const providerValue = useMemo(() => {
        return {
            customFilters,
            itemCount,
            pageKey,
            setItemCount,
        };
    }, [customFilters, itemCount, pageKey]);

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                <FavoritesThemed>
                    <FavoritesHeader itemType={itemType} />
                    {/* (0.15.1) the versions of songs you hearted */}
                    {itemType === LibraryItem.SONG && <HeartedVersions />}
                    <FavoritesContent itemType={itemType} />
                </FavoritesThemed>
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const FavoritesRouteWithBoundary = () => {
    // 0.17: the Sail look has its own Favorites page
    const sail = useIsSail();
    return <PageErrorBoundary>{sail ? <SailFavorites /> : <FavoritesRoute />}</PageErrorBoundary>;
};

export default FavoritesRouteWithBoundary;
