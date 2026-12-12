import { generatePath, useLocation } from 'react-router';

import styles from './sidebar-icon.module.css';

import { AppRoute } from '/@/renderer/router/routes';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { LibraryItem } from '/@/shared/types/domain-types';

interface SidebarIconProps {
    active?: boolean;
    route: string;
    size?: string;
}

// (0.17) through <Icon>, so the pixel set (Sour Studio > Layout > Icons) reaches the sidebar too
const ROUTE_ICONS: Record<string, keyof typeof AppIcon> = {
    [AppRoute.HOME]: 'house',
    [AppRoute.LIBRARY_ALBUM_ARTISTS]: 'artist',
    [AppRoute.LIBRARY_ALBUMS]: 'album',
    [AppRoute.LIBRARY_ARTISTS]: 'artist',
    // (the same two icons as in the phone lists)
    [AppRoute.LIBRARY_INSTRUMENTALS]: 'audioLines',
    [AppRoute.LIBRARY_SONGS]: 'itemSong',
    [AppRoute.LIBRARY_VERSIONS]: 'disc',
    [AppRoute.NOW_PLAYING]: 'mediaPlay',
    [AppRoute.PLAYLISTS]: 'playlist',
    [AppRoute.RADIO]: 'radio',
    [AppRoute.SETTINGS]: 'settings',
    [AppRoute.SOUR_PODCASTS]: 'podcast',
    [generatePath(AppRoute.SEARCH, { itemType: LibraryItem.SONG })]: 'search',
};

const iconFor = (route: string): keyof typeof AppIcon =>
    ROUTE_ICONS[route] ?? (route.startsWith(AppRoute.FAVORITES) ? 'favorite' : 'house');

export const SidebarIcon = ({ active, route, size }: SidebarIconProps) => {
    const location = useLocation();
    const isActive = active !== undefined ? active : location.pathname === route;
    const icon = iconFor(route);
    // sizes come as plain numbers ("25") or CSS lengths; nothing given = the text size, like before
    const dim = size ? (/^\d+(\.\d+)?$/.test(size) ? Number(size) : size) : '1em';
    return (
        <span className={styles.wrapper}>
            <Icon
                color={isActive && icon !== 'favorite' ? 'primary' : undefined}
                fill={isActive && icon === 'favorite' ? 'primary' : undefined}
                icon={icon}
                size={dim}
            />
        </span>
    );
};
