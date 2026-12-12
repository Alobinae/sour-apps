import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate } from 'react-router';

import { openVideoWall } from '/@/renderer/features/hermes-video/components/video-wall';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { openCreatePlaylistModal } from '/@/renderer/features/playlists/components/create-playlist-form';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import { sourCommands } from '/@/renderer/features/sour/components/app-extras';
import { openSourStudio } from '/@/renderer/features/sour/components/sour-studio';
import { useBoxAccess } from '/@/renderer/features/sour/sour-box/box-api';
import { toggleStage } from '/@/renderer/features/sour/stage/sour-stage';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer } from '/@/renderer/store';
import { AppIcon } from '/@/shared/components/icon/icon';
import { LibraryItem } from '/@/shared/types/domain-types';

// One thing the search pop-up can do: a place to jump to (a tile) or a command (a row)
export interface SailAction {
    hint?: string;
    icon: keyof typeof AppIcon;
    id: string;
    // more words that find it when typing
    keywords?: string;
    label: string;
    pixel?: string;
    run: () => void;
    // the pop-up stays open after it (it opens a list inside the pop-up)
    stay?: boolean;
}

// The two new Library pages another part of 0.17 adds. Plain paths for now:
// swap in the AppRoute names once the pages are merged.
const INSTRUMENTALS_PATH = '/library/instrumentals';
const VERSIONS_PATH = '/library/versions';

// The app's places, as the mast lists them (Home, the Library and Sour menus, Favorites, Request) plus Settings
export const useSailPlaces = (): SailAction[] => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const simple = useSourStore((s) => !!s.look.simple);
    const bot = useBoxAccess();
    // music videos come from Hermes Music
    const hermes = !!useHermesUrl();

    const go = (to: string) => () => navigate(to);

    const places: (false | SailAction)[] = [
        { icon: 'home', id: 'home', label: t('page.sidebar.home'), run: go(AppRoute.HOME) },
        {
            icon: 'album',
            id: 'albums',
            keywords: 'library records',
            label: t('page.sidebar.albums'),
            pixel: 'music',
            run: go(AppRoute.LIBRARY_ALBUMS),
        },
        {
            icon: 'artist',
            id: 'artists',
            keywords: 'library bands people',
            label: t('page.sidebar.artists'),
            run: go(AppRoute.LIBRARY_ALBUM_ARTISTS),
        },
        {
            icon: 'itemSong',
            id: 'songs',
            keywords: 'library tracks',
            label: 'Songs',
            pixel: 'note',
            run: go(AppRoute.LIBRARY_SONGS),
        },
        {
            icon: 'playlist',
            id: 'playlists',
            keywords: 'library lists',
            label: t('page.sidebar.playlists'),
            run: go(AppRoute.PLAYLISTS),
        },
        {
            icon: 'waves',
            id: 'instrumentals',
            keywords: 'library no vocals karaoke',
            label: 'Instrumentals',
            run: go(INSTRUMENTALS_PATH),
        },
        {
            icon: 'collection',
            id: 'versions',
            keywords: 'library song versions covers remixes',
            label: 'Versions',
            pixel: 'copy',
            run: go(VERSIONS_PATH),
        },
        hermes && {
            icon: 'musicVideo',
            id: 'videos',
            keywords: 'library songs with their videos',
            label: 'Music videos',
            pixel: 'play',
            run: openVideoWall,
        },
        {
            icon: 'favorite',
            id: 'favorites',
            keywords: 'hearts liked loved',
            label: t('page.sidebar.favorites'),
            run: go(AppRoute.FAVORITES),
        },
        !simple && {
            icon: 'partyPopper',
            id: 'hub',
            keywords: 'friends feed duels gifts',
            label: 'Sour Hub',
            pixel: 'achievement',
            run: go(AppRoute.SOUR_HUB),
        },
        !simple && {
            icon: 'gift',
            id: 'shop',
            keywords: 'game styles points',
            label: 'Shop',
            pixel: 'shop',
            run: go(AppRoute.SOUR_SHOP),
        },
        (!simple || bot) && {
            icon: 'bot',
            id: 'box',
            keywords: 'discord bot',
            label: 'Sour Box',
            pixel: 'beats',
            run: go(AppRoute.SOUR_BOX),
        },
        !simple && {
            icon: 'sparkles',
            id: 'stage',
            keywords: 'full screen now playing lyrics visuals',
            label: 'Sour Stage',
            pixel: 'stage',
            run: () => toggleStage(true),
        },
        !simple && {
            icon: 'podcast',
            id: 'podcasts',
            keywords: 'shows episodes',
            label: 'Podcasts',
            pixel: 'lyrics',
            run: go(AppRoute.SOUR_PODCASTS),
        },
        !simple && {
            icon: 'radio',
            id: 'radio',
            keywords: 'live stations',
            label: 'Radio',
            pixel: 'online',
            run: go(AppRoute.RADIO),
        },
        {
            icon: 'palette',
            id: 'studio',
            keywords: 'looks skins icons holidays visualizers customize',
            label: 'Sour Studio',
            run: openSourStudio,
        },
        {
            icon: 'download',
            id: 'request',
            keywords: 'ask for music add',
            label: 'Request',
            pixel: 'ticket',
            run: go(AppRoute.REQUEST),
        },
        {
            icon: 'settings',
            id: 'settings',
            keywords: 'options preferences',
            label: t('page.sidebar.settings'),
            run: openSettingsModal,
        },
    ];

    return places.filter((place): place is SailAction => !!place);
};

// Commands from the older list that open a place: the tile does that now (when the tile shows)
const PLACE_COMMANDS: [string, string][] = [
    ['Sour Stage (', 'stage'],
    ['Sour Studio (', 'studio'],
    ['Sour Hub (', 'hub'],
    ['Shop (', 'shop'],
];

// The older list had the Sour Library twice (the same page under two names): one row with both sets of words
const LIBRARY_AGAIN = 'Sour Library tools';
const LIBRARY_WORDS = 'storage, wishlist, lyrics doctor';

// "Sour Library (cover wall, tools)" -> name "Sour Library", hint "cover wall, tools"
const split = (label: string) => {
    const match = /^(.*\S)\s*\(([^()]*)\)$/.exec(label);
    return match ? { hint: match[2], label: match[1] } : { hint: undefined, label };
};

const drawing = (label: string): Pick<SailAction, 'icon' | 'pixel'> => {
    if (/^Mix:/.test(label)) return { icon: 'dices', pixel: 'mix' };
    if (/history/i.test(label)) return { icon: 'history' };
    if (/duplicates/i.test(label)) return { icon: 'queue' };
    if (/queue/i.test(label)) return { icon: 'mediaShuffle' };
    if (/^Copy/.test(label)) return { icon: 'clipboardCopy' };
    if (/^People/.test(label)) return { icon: 'user' };
    if (/look/i.test(label)) return { icon: 'palette' };
    if (/^Focus/.test(label)) return { icon: 'expand' };
    if (/^Private/.test(label)) return { icon: 'lock' };
    if (/^Translate/.test(label)) return { icon: 'languages' };
    if (/Library/.test(label)) return { icon: 'library' };
    if (/Stage/.test(label)) return { icon: 'sparkles', pixel: 'stage' };
    if (/Studio/.test(label)) return { icon: 'palette' };
    if (/Hub/.test(label)) return { icon: 'partyPopper', pixel: 'achievement' };
    if (/^Shop/.test(label)) return { icon: 'gift', pixel: 'shop' };
    if (/^Request/.test(label)) return { icon: 'download', pixel: 'ticket' };
    return { icon: 'citrus' };
};

// The commands: Create playlist, everything the older "Sour Player" list had, and the servers.
// `places` are the tiles that show, so a place is not listed twice.
export const useSailCommands = (places: SailAction[], openServers: () => void): SailAction[] => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const server = useCurrentServer();

    const shown = new Set(places.map((place) => place.id));
    const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '-');

    const sour = sourCommands((to) => navigate(to))
        .filter(
            (command) =>
                !command.label.startsWith(LIBRARY_AGAIN) &&
                !PLACE_COMMANDS.some(
                    ([start, place]) => command.label.startsWith(start) && shown.has(place),
                ),
        )
        .map((command): SailAction => {
            const { hint, label } = split(command.label);
            return {
                ...drawing(command.label),
                hint: label === 'Queue history' ? 'Ctrl Alt H' : hint,
                id: `sour-${slug(command.label)}`,
                keywords: label === 'Sour Library' ? `${hint} ${LIBRARY_WORDS}` : hint,
                label,
                run: command.run,
            };
        });

    return [
        {
            icon: 'playlistAdd',
            id: 'create-playlist',
            keywords: 'new playlist make',
            label: t('action.createPlaylist'),
            run: () => openCreatePlaylistModal(server),
        },
        ...sour,
        {
            hint: 'Full lists of results',
            icon: 'search',
            id: 'search-page',
            keywords: 'find everything all results',
            label: 'Search page',
            run: () => navigate(generatePath(AppRoute.SEARCH, { itemType: LibraryItem.SONG })),
        },
        {
            hint: server?.name ? `Now on ${server.name}` : 'Switch or manage',
            icon: 'server',
            id: 'servers',
            keywords: 'server commands switch manage select',
            label: 'Server',
            pixel: 'cloud',
            run: openServers,
            stay: true,
        },
    ];
};

export const matches = (action: SailAction, typed: string) => {
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    const text = `${action.label} ${action.keywords ?? ''} ${action.hint ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
};
