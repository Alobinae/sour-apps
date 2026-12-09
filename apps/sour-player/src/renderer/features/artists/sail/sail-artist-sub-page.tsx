import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ReactNode } from 'react';
import { generatePath, Link, useLocation, useParams } from 'react-router';

import styles from './sail-artist.module.css';

import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { SectionPlay } from '/@/renderer/features/artists/sail/sail-artist-bits';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { LONG_PRESS_PLAY_BEHAVIOR } from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonClick } from '/@/renderer/features/shared/hooks/use-play-button-click';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServerId } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

const useArtistRouteId = () => {
    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };
    return (artistId || albumArtistId || '') as string;
};

// ---- the top of an artist's sub-page (Discography, All songs, Top songs, Favorite songs): a back pill to
// the artist, the page's title, and its buttons ----
export const SailSubPageHead = ({
    actions,
    note,
    title,
    tools,
}: {
    actions?: ReactNode;
    note?: string;
    title: string;
    tools?: ReactNode;
}) => {
    const routeId = useArtistRouteId();
    const serverId = useCurrentServerId();
    const { pathname } = useLocation();
    const detail = useQuery({
        ...artistsQueries.albumArtistDetail({ query: { id: routeId }, serverId }),
        enabled: !!routeId && !!serverId,
    });
    const name = detail.data?.name;
    const back = pathname.startsWith('/library/artists/')
        ? generatePath(AppRoute.LIBRARY_ARTISTS_DETAIL, { artistId: routeId })
        : generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, { albumArtistId: routeId });
    return (
        <header className={clsx(tokens.tokens, styles.subHead)}>
            <Link
                aria-label={name ? `Back to ${name}` : 'Back to the artist'}
                className={clsx(tokens.pill, styles.back)}
                to={back}
            >
                <Icon icon="arrowLeft" size="sm" />
                <span className={styles.backName}>{name || 'Artist'}</span>
            </Link>
            <div className={styles.subTitleRow}>
                <div className={styles.subHeading}>
                    <h1 className={styles.subTitle}>{title}</h1>
                    {note && <span className={styles.note}>{note}</span>}
                </div>
                {actions && <div className={styles.subActions}>{actions}</div>}
            </div>
            {tools && <div className={styles.subTools}>{tools}</div>}
        </header>
    );
};

// Play, Shuffle, Play next and Add to queue for a page of songs
export const SailSongsPlay = ({ songs }: { songs: Song[] }) => {
    const player = usePlayer();
    const play = (type: Play) => {
        if (songs.length) player.addToQueueByData(songs, type);
    };
    const now = usePlayButtonClick({
        onClick: () => play(Play.NOW),
        onLongPress: () => play(LONG_PRESS_PLAY_BEHAVIOR[Play.NOW]),
    });
    return (
        <>
            <button
                className={clsx(tokens.pill, tokens.primary)}
                type="button"
                {...now.handlers}
                {...now.props}
                disabled={!songs.length || now.props.disabled}
            >
                <Icon icon="mediaPlay" size="md" />
                Play
            </button>
            <button
                className={clsx(tokens.pill, styles.bigPill)}
                disabled={!songs.length}
                onClick={() => play(Play.SHUFFLE)}
                type="button"
            >
                <Icon icon="mediaShuffle" size="sm" />
                Shuffle
            </button>
            <SectionPlay disabled={!songs.length} nextAndLast onPlay={play} />
        </>
    );
};

// Discography and All songs are the Albums and Songs lists filtered to the artist: in Sail they get the
// artist's title and back pill above the list
export const SailArtistSubPage = ({ children, title }: { children: ReactNode; title: string }) => (
    <div className={styles.subPage}>
        <SailSubPageHead title={title} />
        <div className={styles.subBody}>{children}</div>
    </div>
);
