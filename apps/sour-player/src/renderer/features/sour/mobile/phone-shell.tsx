import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';

import styles from './phone-shell.module.css';

import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { ProfileAvatar } from '/@/renderer/features/sour/components/profile-bits';
import { isIphone } from '/@/renderer/features/sour/mobile/ios-look';
import { isTabRoot, PHONE_TABS } from '/@/renderer/features/sour/mobile/mobile-nav';
import { deafTo, onTop } from '/@/renderer/features/sour/mobile/on-top';
import { useDriving } from '/@/renderer/features/sour/mobile/phone-features';
import { setNowPlaying, usePhoneShell } from '/@/renderer/features/sour/mobile/phone-store';
import { toggleStage, useStage } from '/@/renderer/features/sour/stage/sour-stage';
import { useMyProfile } from '/@/renderer/features/sour/store/sour.store';
import { AppRoute } from '/@/renderer/router/routes';
import { Icon } from '/@/shared/components/icon/icon';

// The phone shell's helpers: the .sour-phone class (sour-phone.css), the back bar on inner pages,
// long-press menus and swipe-back on iPhone, and what Android's Back button closes first.

// Back (Android's button, or swiping in from the left edge on iPhone): closes the thing on top first
// (a menu, a sheet, the Now Playing screen, driving mode, the Group Play panel). True when it did.
export const phoneBack = (): boolean => {
    // (0.16.2: only what is really open. It used to look for a dialog's root, which stays in the page once any
    // dialog has been opened - from then on Back never closed Now Playing or went back a page)
    const top = onTop();
    if (top) {
        // one Escape, from an element (it bubbles up to whoever listens; Mantine reads the target's
        // attributes, so it can't come from window itself). A pop-over that wouldn't hear it from where the
        // focus is (the sleep timer over Now Playing) gets it directly - Back did nothing there
        const focused = document.activeElement as HTMLElement | null;
        const target = deafTo(top, focused) ? top : (focused ?? document.body);
        target.dispatchEvent(
            new KeyboardEvent('keydown', {
                bubbles: true,
                cancelable: true,
                code: 'Escape',
                key: 'Escape',
            }),
        );
        return true;
    }
    if (useDriving.getState().open) {
        useDriving.setState({ open: false });
        return true;
    }
    if (useStage.getState().open) {
        toggleStage(false);
        return true;
    }
    // (0.17) Sail's Now Playing (the Stage opens over it, so it closes after the Stage)
    if (usePhoneShell.getState().nowPlaying) {
        setNowPlaying(false);
        return true;
    }
    if (useGroupPlayStore.getState().panelOpen) {
        useGroupPlayStore.setState({ panelOpen: false });
        return true;
    }
    return false;
};

export const PhoneShell = () => {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const root = useRef(isTabRoot(pathname));
    root.current = isTabRoot(pathname);
    const path = useRef(pathname);
    path.current = pathname;
    const nav = useRef(navigate);
    nav.current = navigate;

    // the phone look is on while this layout shows
    useEffect(() => {
        document.documentElement.classList.add('sour-phone');
        (window as any).sourBack = phoneBack;
        // Android's Back button asks this first: 'done' (it closed something or went to Home),
        // 'history' (go back a page) or 'exit' (on Home: the app goes to the background, music keeps going)
        (window as any).sourBackKey = (): 'done' | 'exit' | 'history' => {
            if (phoneBack()) return 'done';
            if (!root.current) return 'history';
            if (path.current !== '/') {
                nav.current('/');
                return 'done';
            }
            return 'exit';
        };
        return () => {
            document.documentElement.classList.remove('sour-phone');
            delete (window as any).sourBack;
            delete (window as any).sourBackKey;
        };
    }, []);

    // (0.16) "a page is scrolling" for the styles (sour-phone.css: no blur behind the bars meanwhile)
    useEffect(() => {
        const root = document.documentElement;
        let timer = 0;
        let on = false;
        const onScroll = () => {
            if (!on) {
                on = true;
                root.classList.add('sour-scrolling');
            }
            window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                on = false;
                root.classList.remove('sour-scrolling');
            }, 220);
        };
        document.addEventListener('scroll', onScroll, { capture: true, passive: true });
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener('scroll', onScroll, true);
            root.classList.remove('sour-scrolling');
        };
    }, []);

    // iPhone: long-pressing opens the same menus a right-click does (Safari has no long-press menu
    // event), and swiping in from the left edge goes back
    useEffect(() => {
        if (!isIphone()) return undefined;
        let timer = 0;
        let start: null | { t: number; x: number; y: number } = null;
        let target: EventTarget | null = null;
        let pressed = false;
        const cancel = () => {
            window.clearTimeout(timer);
            timer = 0;
        };
        const down = (e: TouchEvent) => {
            if (e.touches.length !== 1) return;
            const t = e.touches[0];
            start = { t: Date.now(), x: t.clientX, y: t.clientY };
            target = e.target;
            pressed = false;
            const el = e.target as HTMLElement;
            if (el.closest('input, textarea, [contenteditable="true"]')) return;
            cancel();
            timer = window.setTimeout(() => {
                timer = 0;
                pressed = true;
                navigator.vibrate?.(10);
                (target as HTMLElement | null)?.dispatchEvent(
                    new MouseEvent('contextmenu', {
                        bubbles: true,
                        cancelable: true,
                        clientX: t.clientX,
                        clientY: t.clientY,
                    }),
                );
            }, 520);
        };
        const move = (e: TouchEvent) => {
            if (!start) return;
            const t = e.touches[0];
            if (Math.abs(t.clientX - start.x) > 10 || Math.abs(t.clientY - start.y) > 10) cancel();
        };
        const up = (e: TouchEvent) => {
            cancel();
            if (pressed) {
                // the tap that ended the long-press doesn't also click
                e.preventDefault();
                pressed = false;
            }
            const t = e.changedTouches[0];
            if (start && t && start.x < 24 && Date.now() - start.t < 600) {
                const dx = t.clientX - start.x;
                const dy = Math.abs(t.clientY - start.y);
                if (dx > 70 && dy < 50 && !phoneBack() && !root.current) navigate(-1);
            }
            start = null;
        };
        document.addEventListener('touchstart', down, { passive: true });
        document.addEventListener('touchmove', move, { passive: true });
        document.addEventListener('touchend', up, { passive: false });
        document.addEventListener('touchcancel', cancel, { passive: true });
        return () => {
            cancel();
            document.removeEventListener('touchstart', down);
            document.removeEventListener('touchmove', move);
            document.removeEventListener('touchend', up);
            document.removeEventListener('touchcancel', cancel);
        };
    }, [navigate]);

    return null;
};

// (0.17) what Sail's top bar calls a page when the page doesn't name itself (usePhoneTitle)
const PAGE_NAMES: [RegExp, string][] = [
    [/^\/library\/(album-)?artists\/[^/]+\/discography/, 'Discography'],
    [/^\/library\/(album-)?artists\/[^/]+\/top-songs/, 'Top songs'],
    [/^\/library\/(album-)?artists\/[^/]+\/favorite-songs/, 'Favorite songs'],
    [/^\/library\/(album-)?artists\/[^/]+\/songs/, 'Songs'],
    [/^\/library\/(album-)?artists\/[^/]+/, 'Artist'],
    [/^\/library\/(album-)?artists/, 'Artists'],
    [/^\/library\/albums\/.+/, 'Album'],
    [/^\/library\/albums/, 'Albums'],
    [/^\/library\/songs/, 'Songs'],
    [/^\/library\/folders/, 'Folders'],
    [/^\/playlists\/.+/, 'Playlist'],
    [/^\/playlists/, 'Playlists'],
    [new RegExp(`^${AppRoute.NOW_PLAYING}`), 'Queue'],
    [new RegExp(`^${AppRoute.PLAYING}`), 'Now playing'],
    [/^\/(search|find)/, 'Search'],
    [new RegExp(`^${AppRoute.PHONE_LIBRARY}`), 'Library'],
    [new RegExp(`^${AppRoute.PHONE_OFFLINE}`), 'Downloads'],
    [new RegExp(`^${AppRoute.PHONE_TV}`), 'TV party'],
    [new RegExp(`^${AppRoute.SOUR_PODCASTS}`), 'Podcasts'],
    [new RegExp(`^${AppRoute.SOUR_LIBRARY}`), 'Cover wall'],
    [new RegExp(`^${AppRoute.SOUR_SHOP}`), 'Shop'],
    [new RegExp(`^${AppRoute.SOUR_HUB}`), 'Sour Hub'],
    [new RegExp(`^(${AppRoute.SOUR_BOX}|${AppRoute.SOUR_DISCORD_BOT})`), 'Sour Box'],
    [new RegExp(`^${AppRoute.RADIO}`), 'Radio'],
    [new RegExp(`^${AppRoute.SETTINGS}`), 'Settings'],
    [new RegExp(`^${AppRoute.SERVERS}`), 'Servers'],
    [new RegExp(`^${AppRoute.EXPLORE}`), 'Explore'],
];

export const phonePageName = (path: string) =>
    PAGE_NAMES.find(([match]) => match.test(path))?.[1] ??
    PHONE_TABS.find((t) => t.match(path))?.label ??
    '';

const goBack = (navigate: ReturnType<typeof useNavigate>, pathname: string) => {
    // opened from a link straight to this page: back goes to its tab
    if (window.history.length > 1) navigate(-1);
    else navigate(PHONE_TABS.find((t) => t.match(pathname))?.to ?? '/');
};

// the bar with a back button on pages inside a tab (an album, a playlist, settings...)
export const PhoneTopBar = () => {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const sail = useIsSail();
    const named = usePhoneShell((s) => s.title);
    if (isTabRoot(pathname)) return null;
    // (0.17) Sail: a slim glass bar floating over the page, a round back button and the page's name
    if (sail) {
        const title = named || phonePageName(pathname);
        return (
            <header className={styles.sailBar} data-phone-topbar="">
                <button
                    aria-label="Back"
                    className={styles.sailBack}
                    onClick={() => goBack(navigate, pathname)}
                    type="button"
                >
                    <Icon icon="arrowLeftS" size={22} />
                </button>
                <h2 className={styles.sailTitle}>{title}</h2>
            </header>
        );
    }
    const tab = PHONE_TABS.find((t) => t.match(pathname));
    return (
        <div className={styles.topBar}>
            <button
                aria-label="Back"
                className={styles.back}
                onClick={() => goBack(navigate, pathname)}
                type="button"
            >
                <Icon icon="arrowLeftS" size="xl" />
                <span>{tab?.label ?? 'Back'}</span>
            </button>
        </div>
    );
};

// (0.17) Sail: the first page of a tab (Home, Favorites, Request, Friends, Sour) starts with its name, big, and your
// picture on the right (it opens the Sour tab, or your profile when you're on it). It's the first thing in the
// page, so it scrolls away with it.
const OWN_TITLE = new Set<string>([AppRoute.FAVORITES, AppRoute.REQUEST]);

export const PhoneRootTitle = () => {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const mine = useMyProfile().data;
    const tab = PHONE_TABS.find((t) => t.match(pathname));
    // Favorites and Request open with a big title of their own (their hero), so they don't get a second one
    if (!isTabRoot(pathname) || !tab || OWN_TITLE.has(tab.to ?? '')) return null;
    const onSour = tab.to === AppRoute.PHONE_ME;
    return (
        <header className={styles.rootTitle} data-phone-root-title="">
            <h1>{tab.label}</h1>
            {/* the Sour tab has your profile card right below */}
            {!onSour && (
                <button
                    aria-label="You"
                    className={styles.me}
                    onClick={() => navigate(AppRoute.PHONE_ME)}
                    type="button"
                >
                    {mine ? (
                        <ProfileAvatar profile={mine} size={40} />
                    ) : (
                        <Icon icon="user" size={20} />
                    )}
                </button>
            )}
        </header>
    );
};
