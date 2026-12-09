import { useSuspenseQueries } from '@tanstack/react-query';
import clsx from 'clsx';
import { CSSProperties, ReactNode, Suspense, useMemo, useRef } from 'react';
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
import { ArtistItem, useArtistItems } from '/@/renderer/store/settings.store';
import { AlbumArtist, AlbumListSort, LibraryItem, SortOrder } from '/@/shared/types/domain-types';

// the sections under the hero (the bio is part of the hero)
const SECTIONS: string[] = [
    ArtistItem.TOP_SONGS,
    ArtistItem.FAVORITE_SONGS,
    ArtistItem.RECENT_ALBUMS,
    ArtistItem.SIMILAR_ARTISTS,
];
const SONG_SECTIONS: string[] = [ArtistItem.TOP_SONGS, ArtistItem.FAVORITE_SONGS];
// Settings > Artist page as it comes: a fresh install, and an older one where Favorite songs was added at the end
const DEFAULT_ORDERS: string[][] = [
    [
        ArtistItem.BIOGRAPHY,
        ArtistItem.FAVORITE_SONGS,
        ArtistItem.RECENT_ALBUMS,
        ArtistItem.SIMILAR_ARTISTS,
        ArtistItem.TOP_SONGS,
    ],
    [
        ArtistItem.BIOGRAPHY,
        ArtistItem.RECENT_ALBUMS,
        ArtistItem.SIMILAR_ARTISTS,
        ArtistItem.TOP_SONGS,
        ArtistItem.FAVORITE_SONGS,
    ],
];

const useRouteId = () => {
    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };
    return (artistId || albumArtistId) as string;
};

// the big soft picture behind the top of the page: the artist's photo, or their newest cover when they
// have none (the photo's layer is see-through when it doesn't load, so the cover shows instead), blurred as
// much as Settings > Artist background blur says, under a veil of the theme's background so the words on
// it stay readable. With Settings > Artist background off it is a quiet wash of the accent colour instead.
const Backdrop = ({ artist, coverUrl }: { artist: AlbumArtist; coverUrl?: string }) => {
    const { artistBackground, artistBackgroundBlur } = useArtistBackground();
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
            <div
                className={styles.backdropImage}
                style={
                    {
                        '--backdrop-blur': `${artistBackgroundBlur ?? 6}rem`,
                        backgroundImage: layers.join(', '),
                    } as CSSProperties
                }
            />
            <div className={styles.backdropVeil} />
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

    // which sections are on, and their order (Settings > Artist page). The hero (with the bio) is always
    // first; the releases always show, as on the old page.
    const artistItems = useArtistItems();
    const { on, order } = useMemo(() => {
        const enabled: Record<string, boolean> = {};
        const saved: string[] = artistItems.map((item) => item.id);
        // nobody moved anything (one of the two orders the app ships with): use the Sail order, songs side by
        // side right under the top; a list someone arranged is followed as it is
        const ids = DEFAULT_ORDERS.some((order) => order.join() === saved.join())
            ? [...SECTIONS]
            : saved;
        for (const item of artistItems) enabled[item.id] = !item.disabled;
        // (a section missing from an old saved list goes at the end)
        for (const id of SECTIONS) if (!ids.includes(id)) ids.push(id);
        return {
            on: enabled,
            order: ids.filter(
                (id) =>
                    SECTIONS.includes(id) &&
                    (id === ArtistItem.RECENT_ALBUMS || enabled[id] !== false),
            ),
        };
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

    const section = (id: string) => {
        switch (id) {
            case ArtistItem.FAVORITE_SONGS:
                return <SailFavoriteSongs key={id} routeId={routeId} />;
            case ArtistItem.RECENT_ALBUMS:
                return (
                    <SailArtistReleases
                        albumsQuery={albumsQuery}
                        discographyLink={discographyLink}
                        key={id}
                        routeId={routeId}
                    />
                );
            case ArtistItem.SIMILAR_ARTISTS:
                return <SailSimilarArtists key={id} routeId={routeId} />;
            case ArtistItem.TOP_SONGS:
                return <SailTopSongs artistName={name} key={id} routeId={routeId} />;
            default:
                return null;
        }
    };
    // the song sections sit in a grid (side by side when there's room, and gone when both turn out
    // empty); Top songs and Favorite songs share one only when they're next to each other in the order
    const blocks: ReactNode[] = [];
    for (let i = 0; i < order.length; i++) {
        const id = order[i];
        if (!SONG_SECTIONS.includes(id)) {
            blocks.push(section(id));
            continue;
        }
        const pair = [id];
        if (i + 1 < order.length && SONG_SECTIONS.includes(order[i + 1])) {
            pair.push(order[i + 1]);
            i += 1;
        }
        blocks.push(
            <div className={styles.songsGrid} key={pair.join('-')}>
                {pair.map((songsId) => section(songsId))}
            </div>,
        );
    }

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
                        {blocks}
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
