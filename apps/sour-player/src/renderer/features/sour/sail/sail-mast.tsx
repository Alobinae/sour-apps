import { Menu } from '@mantine/core';
import clsx from 'clsx';
import isElectron from 'is-electron';
import { motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import styles from './sail-mast.module.css';

import { openVideoWall } from '/@/renderer/features/hermes-video/components/video-wall';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { openPeople, openProfile } from '/@/renderer/features/sour/components/people';
import { ProfileAvatar } from '/@/renderer/features/sour/components/profile-bits';
import { InboxButton } from '/@/renderer/features/sour/components/social10';
import { openSourStudio } from '/@/renderer/features/sour/components/sour-studio';
import { useBoxAccess } from '/@/renderer/features/sour/sour-box/box-api';
import { toggleStage, useStageOpen } from '/@/renderer/features/sour/stage/sour-stage';
import { useMyProfile, useSourStore } from '/@/renderer/features/sour/store/sour.store';
import {
    openTestLog,
    useIsAdmin,
    useTestLog,
    useTestLogLeft,
} from '/@/renderer/features/sour/updates/test-log';
import { AppMenu } from '/@/renderer/features/titlebar/components/app-menu';
import { useWindowButtons } from '/@/renderer/layouts/window-bar';
import { AppRoute } from '/@/renderer/router/routes';
import { useCommandPalette, useHotkeySettings, useWindowSettings } from '/@/renderer/store';
import { CITRUS } from '/@/shared/citrus';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { Platform } from '/@/shared/types/types';

// Tauri reads this attribute, Electron the CSS (-webkit-app-region): both make the bar move the window
const DRAG = { 'data-tauri-drag-region': true } as const;

interface MenuEntry {
    hint: string;
    icon: keyof typeof AppIcon;
    label: string;
    pixel?: string;
    run: () => void;
}

// The mast: Sail's top bar. Lemon and Shelf on the left, the tabs in the middle, search, inbox, you and
// the window's buttons on the right. The empty parts of it move the window (desktop app).
export const SailMast = ({ onShelf, shelfOpen }: { onShelf: () => void; shelfOpen: boolean }) => {
    const navigate = useNavigate();
    const { windowBarStyle } = useWindowSettings();
    // the desktop app draws its own window buttons (not with the system's frame, "Native")
    const windowButtons = isElectron() && windowBarStyle !== Platform.LINUX;
    const mac = windowButtons && windowBarStyle === Platform.MACOS;

    return (
        <header className={styles.mast} id="sail-mast" {...DRAG}>
            <div className={styles.left} {...DRAG}>
                {mac && <MacButtons />}
                <button
                    aria-label="Home"
                    className={styles.lemon}
                    onClick={() => navigate(AppRoute.HOME)}
                    title="Home"
                    type="button"
                >
                    <Icon icon="citrus" pixel={CITRUS ? 'orange' : 'lemon'} size={20} />
                </button>
                <button
                    aria-expanded={shelfOpen}
                    className={clsx(styles.shelfButton, shelfOpen && styles.on)}
                    data-sail-shelf-toggle
                    onClick={onShelf}
                    title="Your pins, playlists and friends"
                    type="button"
                >
                    <Icon icon="library" size={16} />
                    <span>Shelf</span>
                </button>
                <div className={styles.history}>
                    <button
                        aria-label="Back"
                        className={styles.round}
                        onClick={() => navigate(-1)}
                        title="Back"
                        type="button"
                    >
                        <Icon icon="arrowLeftS" size={18} />
                    </button>
                    <button
                        aria-label="Forward"
                        className={styles.round}
                        onClick={() => navigate(1)}
                        title="Forward"
                        type="button"
                    >
                        <Icon icon="arrowRightS" size={18} />
                    </button>
                </div>
            </div>
            <SailTabs />
            <div className={styles.right} {...DRAG}>
                <SearchPill />
                <span className={styles.inbox}>
                    <InboxButton />
                </span>
                <YouButton />
                {windowButtons && !mac && <WindowButtons />}
            </div>
        </header>
    );
};

// ---------- the tabs ----------
const SailTabs = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const simple = useSourStore((s) => !!s.look.simple);
    const calm = useSourStore((s) => !!s.look.reducedMotion || !!s.look.simple);
    const bot = useBoxAccess();
    const stageOpen = useStageOpen();
    // music videos come from Hermes Music
    const hermes = !!useHermesUrl();
    const sorter = useIsAdmin() && hermes;

    const library: MenuEntry[] = [
        {
            hint: 'Every album',
            icon: 'album',
            label: t('page.sidebar.albums'),
            pixel: 'music',
            run: () => navigate(AppRoute.LIBRARY_ALBUMS),
        },
        {
            hint: 'Everyone in your library',
            icon: 'artist',
            label: t('page.sidebar.artists'),
            run: () => navigate(AppRoute.LIBRARY_ALBUM_ARTISTS),
        },
        {
            hint: 'All the songs',
            icon: 'itemSong',
            label: 'Songs',
            pixel: 'note',
            run: () => navigate(AppRoute.LIBRARY_SONGS),
        },
        {
            hint: 'Yours and shared ones',
            icon: 'playlist',
            label: t('page.sidebar.playlists'),
            run: () => navigate(AppRoute.PLAYLISTS),
        },
        {
            hint: 'Songs with no singing',
            icon: 'audioLines',
            label: 'Instrumentals',
            pixel: 'equalizer',
            run: () => navigate(AppRoute.LIBRARY_INSTRUMENTALS),
        },
        {
            hint: 'Songs with covers, live takes and more',
            icon: 'disc',
            label: 'Versions',
            pixel: 'copy',
            run: () => navigate(AppRoute.LIBRARY_VERSIONS),
        },
        ...(sorter
            ? [
                  {
                      hint: 'Admins: tidy instrumentals and duplicates into versions',
                      icon: 'sort' as const,
                      label: 'Sort versions',
                      run: () => navigate(AppRoute.LIBRARY_SORT_VERSIONS),
                  },
              ]
            : []),
        ...(hermes
            ? [
                  {
                      hint: 'Songs with their videos',
                      icon: 'musicVideo' as const,
                      label: 'Music videos',
                      pixel: 'play',
                      run: openVideoWall,
                  },
              ]
            : []),
    ];

    // Admins get an update before everyone else, with a list of things to check in it: one click away here
    // for as long as this version has such a list (the old sidebar had it under Sour)
    const admin = useIsAdmin();
    const testItems = useTestLog().data?.items.length ?? 0;
    const toTest = useTestLogLeft();
    const testLog: MenuEntry[] =
        admin && testItems
            ? [
                  {
                      hint: toTest
                          ? `${toTest} left to check in this update`
                          : 'All checked. Thank you!',
                      icon: 'list',
                      label: 'Test log',
                      run: openTestLog,
                  },
              ]
            : [];

    const studio: MenuEntry = {
        hint: 'Looks, skins and icons',
        icon: 'palette',
        label: 'Sour Studio',
        run: openSourStudio,
    };
    const box: MenuEntry = {
        hint: 'Music in your Discord',
        icon: 'bot',
        label: 'Sour Box',
        pixel: 'beats',
        run: () => navigate(AppRoute.SOUR_BOX),
    };
    // Simple mode: only the Studio (and the Sour Box for the people who run it), like the old sidebar
    const sour: MenuEntry[] = simple
        ? [...testLog, ...(bot ? [box] : []), studio]
        : [
              ...testLog,
              {
                  hint: 'Friends, duels and gifts',
                  icon: 'partyPopper',
                  label: 'Sour Hub',
                  pixel: 'achievement',
                  run: () => navigate(AppRoute.SOUR_HUB),
              },
              {
                  hint: 'Styles for your profile',
                  icon: 'gift',
                  label: 'Shop',
                  pixel: 'shop',
                  run: () => navigate(AppRoute.SOUR_SHOP),
              },
              box,
              {
                  hint: 'Full screen, lyrics and visuals',
                  icon: 'sparkles',
                  label: 'Sour Stage',
                  pixel: 'stage',
                  run: () => toggleStage(true),
              },
              {
                  hint: 'Shows you follow',
                  icon: 'podcast',
                  label: 'Podcasts',
                  pixel: 'lyrics',
                  run: () => navigate(AppRoute.SOUR_PODCASTS),
              },
              {
                  hint: 'Live stations',
                  icon: 'radio',
                  label: 'Radio',
                  pixel: 'online',
                  run: () => navigate(AppRoute.RADIO),
              },
              studio,
          ];

    const at = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
    const active =
        pathname === AppRoute.HOME
            ? 'home'
            : at('/library') || at(AppRoute.PLAYLISTS)
              ? 'library'
              : at(AppRoute.FAVORITES)
                ? 'favorites'
                : at('/sour') || at(AppRoute.RADIO) || stageOpen
                  ? 'sour'
                  : at(AppRoute.REQUEST)
                    ? 'request'
                    : null;

    const glider = (id: string) =>
        active === id && (
            <motion.span
                className={styles.glider}
                layoutId={calm ? undefined : 'sail-tab'}
                transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            />
        );

    const tab = (id: string, label: string, to: string) => (
        <button
            aria-current={active === id ? 'page' : undefined}
            className={clsx(styles.tab, active === id && styles.active)}
            onClick={() => navigate(to)}
            type="button"
        >
            {glider(id)}
            <span className={styles.tabLabel}>{label}</span>
        </button>
    );

    const menuTab = (id: string, label: string, entries: MenuEntry[]) => (
        <Menu
            classNames={{ dropdown: styles.menu, item: styles.menuItem }}
            closeDelay={140}
            offset={10}
            openDelay={60}
            position="bottom"
            transitionProps={{ duration: 160, transition: 'pop' }}
            trigger="click-hover"
            withinPortal
        >
            <Menu.Target>
                <button className={clsx(styles.tab, active === id && styles.active)} type="button">
                    {glider(id)}
                    <span className={styles.tabLabel}>
                        {label}
                        <Icon className={styles.caret} icon="arrowDownS" size={14} />
                    </span>
                </button>
            </Menu.Target>
            <Menu.Dropdown>
                <div className={styles.menuGrid}>
                    {entries.map((e) => (
                        <Menu.Item key={e.label} onClick={e.run}>
                            <span className={styles.menuRow}>
                                <span className={styles.menuIcon}>
                                    <Icon icon={e.icon} pixel={e.pixel} size={18} />
                                </span>
                                <span className={styles.menuText}>
                                    <span className={styles.menuLabel}>{e.label}</span>
                                    <span className={styles.menuHint}>{e.hint}</span>
                                </span>
                            </span>
                        </Menu.Item>
                    ))}
                </div>
            </Menu.Dropdown>
        </Menu>
    );

    return (
        <nav aria-label="Sour Player" className={styles.tabs}>
            {tab('home', t('page.sidebar.home'), AppRoute.HOME)}
            {menuTab('library', 'Library', library)}
            {tab('favorites', t('page.sidebar.favorites'), AppRoute.FAVORITES)}
            {menuTab('sour', 'Sour', sour)}
            {tab('request', 'Request', AppRoute.REQUEST)}
        </nav>
    );
};

// ---------- search: opens the command palette ----------
const SearchPill = () => {
    const { t } = useTranslation();
    const { open } = useCommandPalette();
    const hotkey = useHotkeySettings().bindings.globalSearch?.hotkey ?? 'mod+k';
    return (
        <button className={styles.search} onClick={open} type="button">
            <Icon icon="search" size={16} />
            <span className={styles.searchText}>{t('common.search')}</span>
            {hotkey && <kbd className={styles.kbd}>{keyLabel(hotkey)}</kbd>}
        </button>
    );
};

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

// 'mod+k' -> "Ctrl K" (or "⌘ K" on a Mac)
const keyLabel = (hotkey: string) =>
    hotkey
        .split('+')
        .map((part) => {
            const key = part.trim().toLowerCase();
            if (key === 'mod') return isMac() ? '⌘' : 'Ctrl';
            if (key === 'ctrl') return 'Ctrl';
            if (key === 'alt') return isMac() ? '⌥' : 'Alt';
            if (key === 'shift') return 'Shift';
            if (key === 'meta') return isMac() ? '⌘' : 'Win';
            return key.length === 1 ? key.toUpperCase() : key;
        })
        .join(' ');

// ---------- you: your picture, with your profile and the app menu ----------
const YouButton = () => {
    const me = useSourStore((s) => s.me);
    const profile = useMyProfile().data;
    return (
        <DropdownMenu position="bottom-end" width={260}>
            <DropdownMenu.Target>
                <button aria-label="You and settings" className={styles.you} type="button">
                    {profile ? (
                        <ProfileAvatar profile={profile} size={30} />
                    ) : (
                        <Icon icon="user" size={16} />
                    )}
                </button>
            </DropdownMenu.Target>
            <DropdownMenu.Dropdown>
                {me && profile && (
                    <>
                        <DropdownMenu.Item
                            leftSection={<Icon icon="user" />}
                            onClick={() => openProfile({ id: profile.id, name: profile.name })}
                        >
                            Your profile
                        </DropdownMenu.Item>
                        <DropdownMenu.Item leftSection={<Icon icon="group" />} onClick={openPeople}>
                            People
                        </DropdownMenu.Item>
                        <DropdownMenu.Divider />
                    </>
                )}
                <AppMenu />
            </DropdownMenu.Dropdown>
        </DropdownMenu>
    );
};

// ---------- the window's buttons (desktop app; the sign-in screens' strip uses them too) ----------
export const WindowButtons = () => {
    const { handleClose, handleMaximize, handleMinimize, maximized } = useWindowButtons();
    return (
        <div className={styles.window}>
            <button
                aria-label="Minimise"
                className={styles.windowButton}
                onClick={handleMinimize}
                type="button"
            >
                <Icon icon="minus" pixel="minimize" size={15} />
            </button>
            <button
                aria-label={maximized ? 'Restore' : 'Maximise'}
                className={styles.windowButton}
                onClick={handleMaximize}
                type="button"
            >
                <Icon icon="square" pixel={maximized ? 'restore' : 'maximize'} size={13} />
            </button>
            <button
                aria-label="Close"
                className={clsx(styles.windowButton, styles.close)}
                onClick={handleClose}
                type="button"
            >
                <Icon icon="x" pixel="close" size={15} />
            </button>
        </div>
    );
};

// macOS-style window bar: three lights on the left
export const MacButtons = () => {
    const { handleClose, handleMaximize, handleMinimize } = useWindowButtons();
    return (
        <div className={styles.lights}>
            <button
                aria-label="Close"
                className={clsx(styles.light, styles.lightClose)}
                onClick={handleClose}
                type="button"
            />
            <button
                aria-label="Minimise"
                className={clsx(styles.light, styles.lightMin)}
                onClick={handleMinimize}
                type="button"
            />
            <button
                aria-label="Maximise"
                className={clsx(styles.light, styles.lightMax)}
                onClick={handleMaximize}
                type="button"
            />
        </div>
    );
};
