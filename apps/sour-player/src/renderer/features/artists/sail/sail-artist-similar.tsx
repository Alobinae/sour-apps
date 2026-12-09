import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './sail-artist.module.css';

import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { useGridColumns } from '/@/renderer/features/artists/sail/sail-artist-bits';
import { ArtistCard } from '/@/renderer/features/artists/sail/sail-artist-cards';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { useCurrentServer } from '/@/renderer/store';
import { AlbumArtist, LibraryItem, RelatedArtist, ServerType } from '/@/shared/types/domain-types';

const ROWS = 2;

// the same artist shape the old page built for its carousel (the menus and drag-and-drop expect it)
const toAlbumArtist = (artist: RelatedArtist, serverId: string, type: ServerType): AlbumArtist => ({
    _itemType: LibraryItem.ALBUM_ARTIST,
    _serverId: serverId,
    _serverType: type,
    albumCount: null,
    biography: null,
    blurHash: null,
    dominantColor: null,
    duration: null,
    genres: [],
    id: artist.id,
    imageId: artist.imageId,
    imageUrl: artist.imageUrl,
    lastPlayedAt: null,
    mbz: null,
    missing: null,
    name: artist.name,
    playCount: null,
    ratedAt: null,
    similarArtists: null,
    songCount: null,
    starredAt: null,
    thumbHash: null,
    userFavorite: artist.userFavorite,
    userRating: artist.userRating,
});

// ---- Similar artists: round cards, two rows, the rest behind "Show all" ----
export const SailSimilarArtists = ({ routeId }: { routeId: string }) => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const [open, setOpen] = useState(false);
    const { columns, ref } = useGridColumns();
    const info = useQuery({
        ...artistsQueries.albumArtistInfo({
            query: { id: routeId, limit: 10 },
            serverId: server?.id,
        }),
        enabled: Boolean(server?.id && routeId),
    });
    const related = info.data?.similarArtists;
    const artists = useMemo(
        () =>
            (related ?? [])
                .filter((artist) => artist.id !== routeId)
                .map((artist) =>
                    toAlbumArtist(
                        artist,
                        server?.id || '',
                        (server?.type as ServerType) || ServerType.JELLYFIN,
                    ),
                ),
        [related, routeId, server?.id, server?.type],
    );

    if (!info.isLoading && !artists.length) return null;
    const title = t('page.albumArtistDetail.relatedArtists');
    const limit = open ? artists.length : columns * ROWS;

    return (
        <section aria-label={title} className={styles.section}>
            <div className={styles.head}>
                <h2 className={tokens.sectionTitle}>{title}</h2>
            </div>
            <div className={styles.grid} ref={ref}>
                {info.isLoading
                    ? Array.from({ length: columns }, (_, i) => (
                          <div
                              aria-hidden
                              className={clsx(styles.placeholder, styles.placeholderRound)}
                              key={i}
                          />
                      ))
                    : artists
                          .slice(0, limit)
                          .map((artist) => <ArtistCard artist={artist} key={artist.id} />)}
            </div>
            {artists.length > columns * ROWS && (
                <button
                    className={clsx(tokens.pill, styles.moreToggle)}
                    onClick={() => setOpen((value) => !value)}
                    type="button"
                >
                    {open ? 'Show less' : `Show all ${artists.length}`}
                </button>
            )}
        </section>
    );
};
