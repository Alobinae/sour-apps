import clsx from 'clsx';
import { useTranslation } from 'react-i18next';

import styles from './sail-home.module.css';
import tokens from './sail-tokens.module.css';

import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { YourMostPlayed } from '/@/renderer/features/hermes-plays/components/your-most-played';
import { ContinueCard } from '/@/renderer/features/home/sail/continue-card';
import { HomeLeaderboard, useLeaderboard } from '/@/renderer/features/home/sail/home-leaderboard';
import { HomePlaylists } from '/@/renderer/features/home/sail/home-playlists';
import { NewlyAdded } from '/@/renderer/features/home/sail/newly-added';
import { AlbumShelf, PlaylistShelf } from '/@/renderer/features/home/sail/sail-shelves';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { HomeBackground } from '/@/renderer/features/sour/components/home-background';
import {
    SOUR_HOME_ITEMS,
    SourHomeSection,
} from '/@/renderer/features/sour/components/home-sections';
import { SourSafe } from '/@/renderer/features/sour/components/sour-safe';
import { PhoneHomeTop } from '/@/renderer/features/sour/mobile/phone-tabs';
import { useSimpleMode } from '/@/renderer/features/sour/store/sour.store';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import { HomeItem, useHomeItems } from '/@/renderer/store';

// Shown in their own places on Sail Home (Newly added and the leaderboard at the top), or gone in 0.17
// (Recently released, Genres); the big picture banner isn't part of Sail: Newly added comes first.
const NOT_IN_LIST = new Set<string>([
    HomeItem.GENRE_BLOBS,
    HomeItem.GENRES,
    HomeItem.LEADERBOARD,
    HomeItem.RECENTLY_ADDED,
    HomeItem.RECENTLY_RELEASED,
    HomeItem.SOUR_HERO,
]);

// (0.17) Home in the Sail look: Newly added first (with Continue where you left off under it) and this week's
// leaderboard on the right with every playlist under it, then the rest of your Home sections in the order you set in Settings. The older
// looks keep the old Home (home-route.tsx).
export const SailHome = () => {
    const { t } = useTranslation();
    const phone = useIsMobile();
    const simple = useSimpleMode();
    const items = useHomeItems().filter((item) => !item.disabled);
    const boardOn = !simple && items.some((item) => item.id === HomeItem.LEADERBOARD);
    const board = !!useLeaderboard().data?.length && boardOn;
    // (0.17) the playlists sit under the leaderboard on computers (phones keep them as a shelf further down)
    const sidePlaylists = !phone && items.some((item) => item.id === HomeItem.PLAYLISTS);
    const side = board || sidePlaylists;

    return (
        <AnimatedPage>
            <HomeBackground />
            <NativeScrollArea>
                <div className={clsx(tokens.tokens, tokens.page)}>
                    {phone && <PhoneHomeTop />}
                    <div className={clsx(styles.top, !side && styles.topSingle)}>
                        <div className={styles.topLeft}>
                            <SourSafe name="home: newly added">
                                <NewlyAdded />
                            </SourSafe>
                            <SourSafe name="home: continue">
                                <ContinueCard />
                            </SourSafe>
                        </div>
                        {side && (
                            <div className={styles.side}>
                                <div className={styles.sideInner}>
                                    {board && (
                                        <SourSafe name="home: leaderboard">
                                            <HomeLeaderboard />
                                        </SourSafe>
                                    )}
                                    {sidePlaylists && (
                                        <SourSafe name="home: playlists">
                                            <HomePlaylists />
                                        </SourSafe>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                    {items.map((item) => {
                        if (NOT_IN_LIST.has(item.id)) return null;
                        if (SOUR_HOME_ITEMS.has(item.id)) {
                            if (simple) return null; // Simple mode: just the music
                            return <SourHomeSection id={item.id} key={item.id} />;
                        }
                        switch (item.id) {
                            case HomeItem.MOST_PLAYED:
                                return <YourMostPlayed key={item.id} />;
                            case HomeItem.PLAYLISTS:
                                // under the leaderboard instead (computers)
                                if (sidePlaylists) return null;
                                return (
                                    <PlaylistShelf key={item.id} title={t('page.home.playlists')} />
                                );
                            case HomeItem.RANDOM:
                                return (
                                    <AlbumShelf
                                        key={item.id}
                                        kind="random"
                                        title={t('page.home.explore')}
                                    />
                                );
                            case HomeItem.RECENTLY_PLAYED:
                                return (
                                    <AlbumShelf
                                        key={item.id}
                                        kind="recentlyPlayed"
                                        title={t('page.home.recentlyPlayed')}
                                    />
                                );
                            default:
                                return null;
                        }
                    })}
                </div>
            </NativeScrollArea>
        </AnimatedPage>
    );
};
