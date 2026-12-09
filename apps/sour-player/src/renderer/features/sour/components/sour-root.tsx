import { useEffect, useLayoutEffect } from 'react';

import {
    BlindWatcher,
    CountdownOverlay,
} from '/@/renderer/features/group-play/components/group-room';
import { LastPlaylistWatcher } from '/@/renderer/features/home/sail/last-playlist-watcher';
import { AlongWatcher } from '/@/renderer/features/sour/components/along-extras';
import { ExtraShortcuts, Splash } from '/@/renderer/features/sour/components/app-extras';
import { BigScreenHint } from '/@/renderer/features/sour/components/big-screen-hint';
import { CustomizeApply } from '/@/renderer/features/sour/components/customize';
import {
    CrossfadeByMood,
    DesktopOffline,
    OpenLinks,
} from '/@/renderer/features/sour/components/extras10';
import { Announcement, DesktopBits } from '/@/renderer/features/sour/components/extras104';
import { SetupGuide } from '/@/renderer/features/sour/components/extras105';
import { HolidayLayer } from '/@/renderer/features/sour/components/holiday-layer';
import { KeepPlaying, UpNextHeadsUp } from '/@/renderer/features/sour/components/keep-playing';
import { MiniPlayer } from '/@/renderer/features/sour/components/mini-player';
import { PlaybackWatcher } from '/@/renderer/features/sour/components/playback10';
import { ShopGifts } from '/@/renderer/features/sour/components/shop';
import { InboxWatcher } from '/@/renderer/features/sour/components/social10';
import {
    SocialWatchers,
    useDailyColorStore,
} from '/@/renderer/features/sour/components/social-watchers';
import { SongMenuAnywhere } from '/@/renderer/features/sour/components/song-menu-anywhere';
import { SourSafe } from '/@/renderer/features/sour/components/sour-safe';
import { TvInvite } from '/@/renderer/features/sour/components/sour-tv';
import { UiTen } from '/@/renderer/features/sour/components/ui10';
import { LiquidTint } from '/@/renderer/features/sour/components/v10';
import { PodcastProgress } from '/@/renderer/features/sour/podcasts/podcasts';
import { LookMigration } from '/@/renderer/features/sour/sail/look-migration';
import { applyAppIcon } from '/@/renderer/features/sour/skins/app-icon';
import { currentHoliday, holidayById } from '/@/renderer/features/sour/skins/holidays';
import { iconStyleFor, uiOf } from '/@/renderer/features/sour/skins/look-kind';
import { loadLookStyles } from '/@/renderer/features/sour/skins/look-styles';
import { AmbiencePlayer } from '/@/renderer/features/sour/stage/ambience';
import { LoopWatcher } from '/@/renderer/features/sour/stage/loop';
import { SourStage } from '/@/renderer/features/sour/stage/sour-stage';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { UpdateRings } from '/@/renderer/features/sour/updates/test-log';
import { VersionDeck } from '/@/renderer/features/sour/versions/version-deck';
import { VersionPrompt } from '/@/renderer/features/sour/versions/version-picker';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { setIconStyle } from '/@/shared/components/icon/icon-style';

const DAILY_COLORS = [
    '#f2c14e',
    '#9bd06b',
    '#ff7a6b',
    '#7c8cff',
    '#ff71ce',
    '#2ed3c6',
    '#ff9f43',
    '#b48ef0',
    '#e84393',
    '#39c0ed',
];
export const dailyColor = (d = new Date()) => {
    const days = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
    return DAILY_COLORS[days % DAILY_COLORS.length];
};

// Spacing for the density slider (Mantine's spacing scale, in rem)
const SPACING: Array<[string, number]> = [
    ['xs', 0.625],
    ['sm', 0.75],
    ['md', 1],
    ['lg', 1.25],
    ['xl', 2],
];

// The look switches from the Sour Studio, as classes and variables on <html>
const LookSwitches = () => {
    const look = useSourStore((s) => s.look);
    // Discord status: installs from before 0.5.3 still point at Feishin's Discord application
    // (which showed "Feishin" and its icon); move them to Sour Player's
    useEffect(() => {
        const settings = useSettingsStore.getState();
        if (settings.discord.clientId === '1165957668758900787') {
            settings.actions.setSettings({ discord: { clientId: '1558346284539318332' } });
        }
    }, []);
    useEffect(() => {
        const root = document.documentElement;
        root.classList.toggle('sour-corners-sharp', look.corners === 'sharp');
        root.classList.toggle('sour-corners-round', look.corners === 'round');
        const simple = !!look.simple;
        root.classList.toggle('sour-simple', simple);
        root.classList.toggle('sour-press', look.pressFx && !look.reducedMotion && !simple);
        root.classList.toggle('sour-cursor', look.cursor && !simple);
        root.classList.toggle('sour-bar-floating', look.barLayout === 'floating');
        root.classList.toggle('sour-glass', look.glass && !simple);
        root.classList.toggle('sour-sidebar-right', look.sidebarRight);
        root.classList.toggle('sour-fade-covers', look.fadeCovers && !look.reducedMotion);
        root.classList.toggle('sour-lemon-loader', look.lemonLoader && !simple);
        const ui = uiOf(look);
        // the v2 panels (sour-v8.css) are only under v2, v0.10 and Bubble; Sail has its own shell
        root.classList.toggle('sour-v8', ui === 'new' || ui === 'liquid' || ui === 'bubble');
        root.classList.toggle('sour-v10', ui === 'liquid');
        // 0.13: soft, round and springy (sour-bubble.css, on top of the v2 panels)
        root.classList.toggle('sour-bubble', ui === 'bubble');
        // 0.17: Sail (its own shell; sour-sail.css restyles the shared page bits and pop-ups)
        root.classList.toggle('sour-sail', ui === 'sail');
        // calm: reduced motion or simple mode (the little "alive" animations rest)
        root.classList.toggle('sour-calm', !!look.reducedMotion || simple);
        loadLookStyles(ui);
    }, [look]);

    // the drawings <Icon> uses (the one place that sets them): before paint, so icons don't flash
    const phone = useIsMobile();
    const iconStyle = iconStyleFor(look.iconSet, uiOf(look), phone);
    useLayoutEffect(() => {
        setIconStyle(iconStyle);
    }, [iconStyle]);

    useEffect(() => {
        const root = document.documentElement;
        for (const [name, rem] of SPACING) {
            if (look.density === 1) root.style.removeProperty(`--mantine-spacing-${name}`);
            else
                root.style.setProperty(
                    `--mantine-spacing-${name}`,
                    `${(rem * look.density).toFixed(3)}rem`,
                );
        }
    }, [look.density]);

    const groupColor = useDailyColorStore((s) => s.color);
    useEffect(() => {
        if (!look.dailyTheme || look.albumAccent) return undefined;
        const apply = () =>
            document.documentElement.style.setProperty(
                '--theme-colors-primary',
                groupColor || dailyColor(),
            );
        apply();
        const timer = setInterval(apply, 10 * 60000);
        return () => {
            clearInterval(timer);
            document.documentElement.style.removeProperty('--theme-colors-primary');
        };
    }, [groupColor, look.albumAccent, look.dailyTheme]);
    return null;
};

// Holiday skins switch on by themselves for each holiday and your own theme comes back afterwards.
// Picking another theme during a holiday is respected until the next one.
const HolidaySkin = () => {
    const holidays = useSourStore((s) => s.look.holidays);
    const iconPack = useSourStore((s) => s.look.iconPack);
    useEffect(() => {
        const check = () => {
            const { holidayRestore, set } = useSourStore.getState();
            const settings = useSettingsStore.getState();
            const theme = settings.general.theme;
            const holiday = holidays ? currentHoliday() : null;
            if (holiday) {
                if (!settings.general.followSystemTheme && holidayRestore?.holiday !== holiday.id) {
                    set({
                        holidayRestore: {
                            holiday: holiday.id,
                            theme:
                                holidayRestore &&
                                holidayById(holidayRestore.holiday)?.theme === theme
                                    ? holidayRestore.theme
                                    : theme,
                        },
                    });
                    if (theme !== holiday.theme)
                        settings.actions.setSettings({ general: { theme: holiday.theme } });
                }
            } else if (holidayRestore) {
                if (holidayById(holidayRestore.holiday)?.theme === theme)
                    settings.actions.setSettings({ general: { theme: holidayRestore.theme } });
                set({ holidayRestore: null });
            }
            applyAppIcon(useSourStore.getState().look.iconPack, holiday?.emoji ?? null).catch(
                () => {},
            );
        };
        check();
        const timer = setInterval(check, 30 * 60000);
        return () => clearInterval(timer);
    }, [holidays, iconPack]);
    return null;
};

// Everything Sour Player shows on top of the app, each piece on its own so one can't break another.
export const SourRoot = () => (
    <>
        <SourSafe name="look switches">
            <LookSwitches />
        </SourSafe>
        <SourSafe name="holiday skin">
            <HolidaySkin />
        </SourSafe>
        <SourSafe name="holiday layer">
            <HolidayLayer />
        </SourSafe>
        <SourSafe name="listen along extras">
            <AlongWatcher />
        </SourSafe>
        <SourSafe name="v0.10 look">
            <UiTen />
        </SourSafe>
        <SourSafe name="v0.10 extras">
            <DesktopOffline />
            <CrossfadeByMood />
            <OpenLinks />
        </SourSafe>
        <SourSafe name="playback tools">
            <PlaybackWatcher />
            <AmbiencePlayer />
            <VersionDeck />
            <VersionPrompt />
            <UpdateRings />
            <SongMenuAnywhere />
            <PodcastProgress />
        </SourSafe>
        <SourSafe name="last playlist">
            <LastPlaylistWatcher />
        </SourSafe>
        <SourSafe name="setup guide">
            <SetupGuide />
        </SourSafe>
        <SourSafe name="desktop extras">
            <DesktopBits />
            <Announcement />
        </SourSafe>
        <SourSafe name="inbox">
            <InboxWatcher />
        </SourSafe>
        <SourSafe name="shop gifts">
            <ShopGifts />
        </SourSafe>
        <SourSafe name="customize">
            <CustomizeApply />
        </SourSafe>
        <SourSafe name="liquid tint">
            <LiquidTint />
        </SourSafe>
        <SourSafe name="look migration">
            <LookMigration />
        </SourSafe>
        <SourSafe name="big screen hint">
            <BigScreenHint />
        </SourSafe>
        <SourSafe name="mini player">
            <MiniPlayer />
        </SourSafe>
        <SourSafe name="keep playing">
            <KeepPlaying />
            <UpNextHeadsUp />
        </SourSafe>
        <SourSafe name="sour tv">
            <TvInvite />
        </SourSafe>
        <SourSafe name="stage">
            <SourStage />
        </SourSafe>
        <SourSafe name="loop">
            <LoopWatcher />
        </SourSafe>
        <SourSafe name="social">
            <SocialWatchers />
        </SourSafe>
        <SourSafe name="group countdown">
            <CountdownOverlay />
        </SourSafe>
        <SourSafe name="blind round">
            <BlindWatcher />
        </SourSafe>
        <SourSafe name="splash">
            <Splash />
        </SourSafe>
        <SourSafe name="shortcuts">
            <ExtraShortcuts />
        </SourSafe>
    </>
);
