import { useMemo, useState } from 'react';

import { ListContext } from '/@/renderer/context/list-context';
import { FolderListContent } from '/@/renderer/features/folders/components/folder-list-content';
import { FolderListHeader } from '/@/renderer/features/folders/components/folder-list-header';
import { SailFolderList } from '/@/renderer/features/folders/sail/sail-folder-list';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { ListWithSidebarContainer } from '/@/renderer/features/shared/components/list-with-sidebar-container';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { ItemListKey } from '/@/shared/types/types';

const FolderListRoute = () => {
    const pageKey = ItemListKey.SONG;

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);
    // (0.17) Sail (computers and phones): where you are as pills, the folders as rows, the songs under them
    const sail = useIsSail();

    const providerValue = useMemo(() => {
        return {
            id: undefined,
            itemCount,
            pageKey,
            setItemCount,
        };
    }, [itemCount, pageKey]);

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                {sail ? (
                    <SailFolderList />
                ) : (
                    <>
                        <FolderListHeader />
                        <ListWithSidebarContainer useBreakpoint>
                            <FolderListContent />
                        </ListWithSidebarContainer>
                    </>
                )}
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const FolderListRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <FolderListRoute />
        </PageErrorBoundary>
    );
};

export default FolderListRouteWithBoundary;
