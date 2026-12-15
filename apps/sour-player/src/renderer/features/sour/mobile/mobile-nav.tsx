import clsx from 'clsx';
import { useLocation, useNavigate } from 'react-router';

import styles from './mobile-nav.module.css';

import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import { openRequestWindow } from '/@/renderer/features/hermes-request/components/request-button';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { useInbox } from '/@/renderer/features/sour/components/social10';
import { useSourProfiles, useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { AppRoute } from '/@/renderer/router/routes';
import { Icon } from '/@/shared/components/icon/icon';

// the places on a phone, and which pages belong to each (so the right tab lights up). (0.17) Request is a
// page too in Sail (the older looks keep its window). (0.16) Favorites has the tab the Library had (the
// Library is a part of Home now), Group Play lives in Friends, and "You" is called Sour.
export const PHONE_TABS: {
    action?: () => void;
    icon: Parameters<typeof Icon>[0]['icon'];
    label: string;
    match: (path: string) => boolean;
    to?: string;
}[] = [
    // Search lives in the search bar at the top of Home and Library (0.11, after Substreamer)
    {
        icon: 'house',
        label: 'Home',
        match: (p) =>
            p === '/' ||
            p === '' ||
            p.startsWith(AppRoute.PHONE_SEARCH) ||
            p.startsWith('/search') ||
            p.startsWith(AppRoute.PHONE_LIBRARY) ||
            p.startsWith('/library') ||
            p.startsWith('/playlists') ||
            p.startsWith('/radio') ||
            p.startsWith(AppRoute.SOUR_PODCASTS) ||
            p.startsWith(AppRoute.PHONE_OFFLINE) ||
            p.startsWith(AppRoute.SOUR_LIBRARY),
        to: AppRoute.HOME,
    },
    {
        icon: 'favorite',
        label: 'Favorites',
        match: (p) => p.startsWith(AppRoute.FAVORITES),
        to: AppRoute.FAVORITES,
    },
    {
        icon: 'plus',
        label: 'Request',
        match: (p) => p.startsWith(AppRoute.REQUEST),
        to: AppRoute.REQUEST,
    },
    {
        icon: 'group',
        label: 'Friends',
        match: (p) => p.startsWith(AppRoute.SOUR_PEOPLE),
        to: AppRoute.SOUR_PEOPLE,
    },
    {
        icon: 'citrus',
        label: 'Sour',
        // Sour Hub and the Shop are in the Sour tab (like the Sour menu on computers)
        match: (p) =>
            p.startsWith(AppRoute.PHONE_ME) ||
            p.startsWith(AppRoute.SETTINGS) ||
            p.startsWith(AppRoute.SOUR_HUB) ||
            p.startsWith(AppRoute.SOUR_SHOP),
        to: AppRoute.PHONE_ME,
    },
];

// the tab roots: pages with no back button
export const isTabRoot = (path: string) =>
    path === '/' || PHONE_TABS.some((t) => !!t.to && t.to !== '/' && path === t.to);

// Phones: the tab bar at the bottom, like any music app. Tapping the tab you're on takes its page
// back to the top. (0.17) In Sail it is a floating glass pill: the place you're in is an accent pill
// with its name, the others are icons (their names are still read out).
export const MobileNav = () => {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const sail = useIsSail();
    const unread = (useInbox().data ?? []).filter((m) => !m.read).length;
    const me = useSourStore((s) => s.me);
    const online = (useSourProfiles().data ?? []).filter((p) => p.online && p.id !== me?.id).length;
    // in a group: Friends (where Group Play lives) shows its dot
    const grouped = useGroupPlayStore((s) => !!s.code);
    return (
        <nav
            aria-label={sail ? 'Places' : undefined}
            // (0.17.3) sour-floatbar / sour-sail-floatbar: plain names the scrolling styles can point at
            // (sour-phone.css, sail/phone.css)
            className={clsx(styles.nav, 'sour-floatbar', {
                'sour-sail-floatbar': sail,
                [styles.sail]: sail,
            })}
            data-phone-float={sail ? '' : undefined}
        >
            {PHONE_TABS.map((tab) => {
                const active = tab.match(pathname);
                const badge =
                    tab.label === 'Sour'
                        ? unread
                        : tab.label === 'Friends'
                          ? online || (grouped ? 1 : 0)
                          : 0;
                return (
                    <button
                        aria-current={active ? 'page' : undefined}
                        aria-label={
                            sail && tab.label === 'Sour' && unread
                                ? `Sour, ${unread} unread`
                                : tab.label
                        }
                        className={clsx(styles.item, { [styles.active]: active })}
                        key={tab.label}
                        onClick={() => {
                            if (tab.action) {
                                tab.action();
                                return;
                            }
                            // the older looks: Request opens its window, as before 0.17
                            if (!sail && tab.to === AppRoute.REQUEST) {
                                openRequestWindow();
                                return;
                            }
                            if (!tab.to) return;
                            if (active && pathname === tab.to) {
                                document
                                    .querySelectorAll('#mobile-layout main, #mobile-layout main *')
                                    .forEach((el) => {
                                        if (el.scrollTop > 0)
                                            el.scrollTo({ behavior: 'smooth', top: 0 });
                                    });
                                return;
                            }
                            navigate(tab.to);
                        }}
                        type="button"
                    >
                        <span className={styles.iconWrap}>
                            <Icon icon={tab.icon} size={sail ? 22 : 'lg'} />
                            {!!badge && (
                                <span className={tab.label === 'Sour' ? styles.badge : styles.dot}>
                                    {tab.label === 'Sour' ? (badge > 9 ? '9+' : badge) : ''}
                                </span>
                            )}
                        </span>
                        {/* Sail: only the place you're in shows its name (the button's label says it for
                            screen readers) */}
                        <span aria-hidden={sail || undefined} className={styles.label}>
                            {tab.label}
                        </span>
                    </button>
                );
            })}
        </nav>
    );
};
