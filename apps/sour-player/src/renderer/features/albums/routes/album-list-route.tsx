import { lazy, Suspense, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { ListContext } from '/@/renderer/context/list-context';
import { AlbumListContent } from '/@/renderer/features/albums/components/album-list-content';
import { AlbumListHeader } from '/@/renderer/features/albums/components/album-list-header';
import { SailAlbumListHeader } from '/@/renderer/features/albums/sail/sail-album-list-header';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { ListWithSidebarContainer } from '/@/renderer/features/shared/components/list-with-sidebar-container';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import {
    SailListFrame,
    SailListTitle,
    useListDisplay,
} from '/@/renderer/features/shared/sail/sail-list';
import { useIsSailDesktop } from '/@/renderer/features/shared/sail/use-sail-desktop';
import { isModern } from '/@/renderer/features/sour/skins/look-kind';
import { useUi } from '/@/renderer/features/sour/store/sour.store';
import { usePageSidebar } from '/@/renderer/store/app.store';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { AlbumListQuery } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const SourLibrary = lazy(() => import('/@/renderer/features/sour/routes/sour-library-route'));

const AlbumTabs = ({
    onChange,
    value,
}: {
    onChange: (v: 'albums' | 'tools') => void;
    value: string;
}) => (
    <div style={{ padding: '10px 16px 0' }}>
        <SegmentedControl
            data={[
                { label: 'Albums', value: 'albums' },
                { label: 'Tools', value: 'tools' },
            ]}
            onChange={(v) => onChange(v as 'albums' | 'tools')}
            size="xs"
            value={value}
        />
    </div>
);

const SAIL_TABS = [
    { label: 'Albums', value: 'albums' },
    { label: 'Tools', value: 'tools' },
];

const getPageKey = (options: { albumArtistId?: string }) => {
    if (options.albumArtistId) {
        return ItemListKey.ALBUM_ARTIST_ALBUM;
    }

    return ItemListKey.ALBUM;
};

const AlbumListRoute = () => {
    const { t } = useTranslation();
    const { albumArtistId } = useParams();
    const pageKey = getPageKey({ albumArtistId });

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);
    const [isSidebarOpen, setIsSidebarOpen] = usePageSidebar(pageKey);
    // the v0.10 look: Sour Library's wall, timeline, folders and tools live in an Albums > Tools tab
    const canTools = isModern(useUi()) && pageKey === ItemListKey.ALBUM;
    const [tools, setTools] = useState<'albums' | 'tools'>(() =>
        window.location.hash.includes('tab=tools') ? 'tools' : 'albums',
    );
    const showTools = canTools && tools === 'tools';
    // (0.17) Sail on computers: a Sail title and row of pills; the filters open in a drawer instead of the
    // column on the left (which stays closed here)
    const sail = useIsSailDesktop();
    const display = useListDisplay(ItemListKey.ALBUM);

    const customFilters: Partial<AlbumListQuery> = useMemo(() => {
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
        const tabs = canTools
            ? {
                  onTab: (value: string) => setTools(value as 'albums' | 'tools'),
                  tab: showTools ? 'tools' : 'albums',
                  tabs: SAIL_TABS,
              }
            : {};
        return (
            <AnimatedPage>
                <ListContext.Provider value={providerValue}>
                    {showTools ? (
                        <SailListFrame
                            header={<SailListTitle title={t('page.sidebar.albums')} {...tabs} />}
                        >
                            <Suspense fallback={null}>
                                <SourLibrary />
                            </Suspense>
                        </SailListFrame>
                    ) : (
                        <SailListFrame display={display} header={<SailAlbumListHeader {...tabs} />}>
                            <ListWithSidebarContainer>
                                <AlbumListContent />
                            </ListWithSidebarContainer>
                        </SailListFrame>
                    )}
                </ListContext.Provider>
            </AnimatedPage>
        );
    }

    if (showTools) {
        return (
            <AnimatedPage>
                <AlbumTabs onChange={setTools} value="tools" />
                <Suspense fallback={null}>
                    <SourLibrary />
                </Suspense>
            </AnimatedPage>
        );
    }

    return (
        <AnimatedPage>
            {canTools && <AlbumTabs onChange={setTools} value="albums" />}
            <ListContext.Provider value={providerValue}>
                <AlbumListHeader />
                <ListWithSidebarContainer>
                    <AlbumListContent />
                </ListWithSidebarContainer>
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const AlbumListRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <AlbumListRoute />
        </PageErrorBoundary>
    );
};

export default AlbumListRouteWithBoundary;
