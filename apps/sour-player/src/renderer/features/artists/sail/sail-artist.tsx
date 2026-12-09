import { useSuspenseQueries } from '@tanstack/react-query';
import clsx from 'clsx';
import { Suspense, useMemo, useRef } from 'react';
import { createSearchParams, generatePath, useParams } from 'react-router';

import styles from './sail-artist.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { useNativeScrollPersist } from '/@/renderer/components/native-scroll-area/use-native-scroll-persist';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { SailArtistHero } from '/@/renderer/features/artists/sail/sail-artist-hero';
import { SailArtistReleases } from '/@/renderer/features/artists/sail/sail-artist-releases';
import { SailSimilarArtists } from '/@/renderer/features/artists/sail/sail-artist-similar';
import {
    SailFavoriteSongs,
    SailTopSongs,
} from '/@/renderer/features/artists/sail/sail-artist-songs';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { AppRoute } from '/@/renderer/router/routes';
import { useArtistBackground, useCurrentServerId } from '/@/renderer/store';
import { useArtistItems } from '/@/renderer/store/settings.store';
import { AlbumArtist, AlbumListSort, LibraryItem, SortOrder } from '/@/shared/types/domain-types';

const useRouteId = () => {
    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };
    return (artistId || albumArtistId) as string;
};

// the big soft picture behind the top of the page: the artist's photo, or their newest cover when they
// have none (the photo's layer is see-through when it doesn't load, so the cover shows instead). With
// Settings > Artist background off it is a quiet wash of the accent colour instead.
const Backdrop = ({ artist, coverUrl }: { artist: AlbumArtist; coverUrl?: string }) => {
    const { artistBackground } = useArtistBackground();
    const photoUrl = useItemImageUrl({
        id: artist.imageId || undefined,
        imageUrl: artist.imageUrl,
        itemType: LibraryItem.ALBUM_ARTIST,
        type: 'header',
    });
    const layers = [photoUrl, coverUrl]
        .filter((url): url is string => !!url)
        .map((url) => `url("${url.replace(/"/g, '%22')}")`);
    if (!artistBackground || !layers.length)
        return <div aria-hidden className={clsx(styles.backdrop, styles.backdropPlain)} />;
    return (
        <div aria-hidden className={styles.backdrop}>
            <div className={styles.backdropImage} style={{ backgroundImage: layers.join(', ') }} />
        </div>
    );
};

const SailArtistPage = () => {
    const routeId = useRouteId();
    const serverId = useCurrentServerId();
    const scrollRef = useRef<HTMLDivElement>(null);
    const heroRef = useRef<HTMLDivElement>(null);
    useNativeScrollPersist({ enabled: true, scrollRef });

    // the same two requests as the old page
    const [detailQuery, albumsQuery] = useSuspenseQueries({
        queries: [
            artistsQueries.albumArtistDetail({ query: { id: routeId }, serverId }),
            albumQueries.list({
                query: {
                    artistIds: [routeId],
                    limit: -1,
                    sortBy: AlbumListSort.RELEASE_DATE,
                    sortOrder: SortOrder.DESC,
                    startIndex: 0,
                },
                serverId,
            }),
        ],
    });
    const artist = detailQuery.data;
    const name = artist?.name || '';

    // which sections are on (Settings > Artist page); the order here is Sail's
    const artistItems = useArtistItems();
    const on = useMemo(() => {
        const enabled: Record<string, boolean> = {};
        for (const item of artistItems) enabled[item.id] = !item.disabled;
        return enabled;
    }, [artistItems]);

    const params = createSearchParams({ artistId: routeId, artistName: name }).toString();
    const discographyLink = `${generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_DISCOGRAPHY, {
        albumArtistId: routeId,
    })}?${params}`;
    const songsLink = `${generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_SONGS, {
        albumArtistId: routeId,
    })}?${params}`;

    const newest = albumsQuery.data?.items?.find((album) => album.imageUrl || album.imageId);
    const coverUrl = useItemImageUrl({
        id: newest?.imageId || undefined,
        imageUrl: newest?.imageUrl,
        itemType: LibraryItem.ALBUM,
        serverId: newest?._serverId,
        type: 'itemCard',
    });

    const songsBlocks = [
        on.topSongs !== false && <SailTopSongs artistName={name} key="top" routeId={routeId} />,
        on.favoriteSongs !== false && <SailFavoriteSongs key="favorite" routeId={routeId} />,
    ].filter(Boolean);

    return (
        <AnimatedPage key={`sail-artist-${routeId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.PlayButton
                                ids={[routeId]}
                                itemType={LibraryItem.ALBUM_ARTIST}
                                variant="default"
                            />
                            <LibraryHeaderBar.Title>{name}</LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    ),
                    offset: 200,
                    target: heroRef,
                }}
                ref={scrollRef}
            >
                <div className={clsx(tokens.tokens, styles.root)}>
                    {artist && <Backdrop artist={artist} coverUrl={coverUrl} />}
                    <div className={clsx(tokens.page, styles.page)}>
                        {artist ? (
                            <SailArtistHero
                                albumsQuery={albumsQuery}
                                artist={artist}
                                discographyLink={discographyLink}
                                ref={heroRef}
                                routeId={routeId}
                                showBio={on.biography !== false}
                                songsLink={songsLink}
                            />
                        ) : (
                            <p className={styles.note}>{"Couldn't find this artist."}</p>
                        )}
                        {songsBlocks.length > 0 && (
                            <div className={styles.songsGrid}>{songsBlocks}</div>
                        )}
                        <SailArtistReleases
                            albumsQuery={albumsQuery}
                            discographyLink={discographyLink}
                            routeId={routeId}
                        />
                        {on.similarArtists !== false && <SailSimilarArtists routeId={routeId} />}
                    </div>
                </div>
            </NativeScrollArea>
        </AnimatedPage>
    );
};

// while the artist loads: the shape of the top of the page
const Loading = () => (
    <div className={clsx(tokens.tokens, tokens.page)}>
        <div aria-hidden className={styles.hero}>
            <div className={clsx(styles.photoWrap, styles.placeholder, styles.placeholderRound)} />
            <div className={styles.info}>
                <div className={clsx(styles.placeholder, styles.placeholderLine)} />
                <div
                    className={clsx(
                        styles.placeholder,
                        styles.placeholderLine,
                        styles.placeholderShort,
                    )}
                />
            </div>
        </div>
    </div>
);

// (0.17) the artist page in the Sail look; the older looks keep album-artist-detail-route.tsx's page
export const SailArtist = () => {
    const routeId = useRouteId();
    return (
        <Suspense fallback={<Loading />} key={`sail-artist-suspense-${routeId}`}>
            <SailArtistPage />
        </Suspense>
    );
};
