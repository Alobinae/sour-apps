import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';

import styles from './sail-album-detail.module.css';

import { queryKeys } from '/@/renderer/api/query-keys';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import {
    AlbumDetailSongsTable,
    AlbumMetadataExternalLinks,
    AlbumMetadataTags,
} from '/@/renderer/features/albums/components/album-detail-content';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import { MoreByArtist } from '/@/renderer/features/albums/sail/more-by-artist';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { useIsPlayerFetching, usePlayer } from '/@/renderer/features/player/context/player-context';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import { useSetRating } from '/@/renderer/features/shared/hooks/use-set-rating';
import { useIsMutatingCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useIsMutatingDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import { useIsMutatingRating } from '/@/renderer/features/shared/mutations/set-rating-mutation';
import {
    openAddToPlaylist,
    SailAction,
    SailAddMenu,
    SailCover,
    SailDetailTop,
    SailGlow,
    SailWash,
} from '/@/renderer/features/shared/sail-detail/sail-detail';
import detail from '/@/renderer/features/shared/sail-detail/sail-detail.module.css';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { useFastAverageColor } from '/@/renderer/hooks';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useAlbumBackground,
    useCurrentServerId,
    useExternalLinks,
    useShowFavorites,
    useShowRatings,
} from '/@/renderer/store';
import { useArtistRadioCount } from '/@/renderer/store/settings.store';
import { formatDurationString, formatPartialIsoDateUTC, formatSizeString } from '/@/renderer/utils';
import { replaceURLWithHTMLLinks } from '/@/renderer/utils/linkify';
import { normalizeReleaseTypes } from '/@/renderer/utils/normalize-release-types';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';
import { Rating } from '/@/shared/components/rating/rating';
import { Spoiler } from '/@/shared/components/spoiler/spoiler';
import { Album, ExplicitStatus, LibraryItem, ServerType } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// the facts in one line: when it came out, how many songs, how long (and the rest the older page showed)
const useAlbumFacts = (album: Album) => {
    const { t } = useTranslation();
    const facts: string[] = [];

    const range = album.trackYearRange;
    if (range && range.max !== range.min) facts.push(`${range.min}-${range.max}`);

    const originalDiffers = album.originalDate && album.originalDate !== album.releaseDate;
    const originalYearDiffers =
        album.originalYear && album.releaseYear != null && album.originalYear !== album.releaseYear;
    if (album.originalDate && originalDiffers) {
        facts.push(formatPartialIsoDateUTC(album.originalDate));
    } else if (album.originalYear && originalYearDiffers) {
        facts.push(String(album.originalYear));
    }

    const released = facts.length > 0 ? `${t('page.albumDetail.released')} ` : '';
    if (album.releaseDate) {
        facts.push(`${released}${formatPartialIsoDateUTC(album.releaseDate)}`);
    } else if (album.releaseYear != null && album.releaseYear > 0) {
        facts.push(`${released}${album.releaseYear}`);
    }

    facts.push(plural(album.songCount || album.songs?.length || 0, 'song'));
    if (album.duration) facts.push(formatDurationString(album.duration));
    if (album.explicitStatus === ExplicitStatus.EXPLICIT) facts.push(t('common.explicit'));
    if (album.explicitStatus === ExplicitStatus.CLEAN) facts.push(t('common.clean'));
    if (album.playCount) facts.push(plural(album.playCount, 'play'));
    if (album.size) facts.push(formatSizeString(album.size));
    return facts;
};

const SailAlbumTop = ({ album }: { album: Album }) => {
    const { t } = useTranslation();
    const serverId = useCurrentServerId();
    const queryClient = useQueryClient();
    const { addToQueueByData, addToQueueByFetch } = usePlayer();
    const isPlayerFetching = useIsPlayerFetching();
    const radioCount = useArtistRadioCount();
    const showFavorites = useShowFavorites();
    const showRatings = useShowRatings();
    const setFavorite = useSetFavorite();
    const setRating = useSetRating();
    const addingFavorite = useIsMutatingCreateFavorite();
    const removingFavorite = useIsMutatingDeleteFavorite();
    const mutatingFavorite = addingFavorite || removingFavorite;
    const mutatingRating = useIsMutatingRating();
    const facts = useAlbumFacts(album);

    const showRating =
        showRatings &&
        (album._serverType === ServerType.NAVIDROME || album._serverType === ServerType.SUBSONIC);

    const play = (type: Play) => {
        if (!serverId) return;
        addToQueueByFetch(serverId, [album.id], LibraryItem.ALBUM, type);
    };

    const albumRadio = async () => {
        if (!serverId) return;
        try {
            const songs = await queryClient.fetchQuery({
                ...songsQueries.albumRadio({
                    query: { albumId: album.id, count: radioCount },
                    serverId,
                }),
                queryKey: queryKeys.player.fetch({ albumId: album.id }),
            });
            if (songs && songs.length > 0) addToQueueByData(songs, Play.NOW);
        } catch (error) {
            console.error('Failed to load album radio:', error);
        }
    };

    const releaseType = album.releaseType ? normalizeReleaseTypes([album.releaseType], t)[0] : null;

    return (
        <SailDetailTop
            actions={
                <>
                    <SailAction
                        icon="mediaPlay"
                        kind="play"
                        label="Play"
                        onClick={() => play(Play.NOW)}
                    />
                    <SailAction
                        icon="mediaShuffle"
                        label="Shuffle"
                        onClick={() => play(Play.SHUFFLE)}
                    />
                    {showFavorites && (
                        <SailAction
                            active={album.userFavorite}
                            disabled={mutatingFavorite}
                            icon="favorite"
                            iconFill={album.userFavorite ? 'primary' : undefined}
                            label={
                                album.userFavorite
                                    ? 'Take out of your favorites'
                                    : 'Add to your favorites'
                            }
                            onClick={() =>
                                setFavorite(
                                    album._serverId,
                                    [album.id],
                                    LibraryItem.ALBUM,
                                    !album.userFavorite,
                                )
                            }
                            showLabel={false}
                        />
                    )}
                    {showRating && (
                        <div className={detail.rating}>
                            <Rating
                                onChange={(rating) =>
                                    setRating(
                                        album._serverId,
                                        [album.id],
                                        LibraryItem.ALBUM,
                                        rating,
                                    )
                                }
                                readOnly={mutatingRating}
                                size="md"
                                value={album.userRating || 0}
                            />
                        </div>
                    )}
                    <SailAddMenu
                        extra={
                            <DropdownMenu.Item
                                disabled={isPlayerFetching}
                                leftSection={<Icon icon="radio" />}
                                onClick={() => void albumRadio()}
                            >
                                {t('player.albumRadio')}
                            </DropdownMenu.Item>
                        }
                        onAddToPlaylist={() => openAddToPlaylist(LibraryItem.ALBUM, [album.id])}
                        onPlay={play}
                    />
                    <SailAction
                        icon="ellipsisHorizontal"
                        label="More"
                        onClick={(event) =>
                            ContextMenuController.call({
                                cmd: { items: [album], type: LibraryItem.ALBUM },
                                event,
                            })
                        }
                        showLabel={false}
                    />
                </>
            }
            byline={
                <JoinedArtists
                    artistName={album.albumArtistName || ''}
                    artists={album.albumArtists || []}
                    linkProps={{ fw: 700 }}
                    rootTextProps={{ fw: 600, size: 'lg' }}
                />
            }
            cover={
                <SailCover
                    blurHash={album.blurHash}
                    dominantColor={album.dominantColor}
                    explicitStatus={album.explicitStatus}
                    imageId={album.imageId}
                    imageUrl={album.imageUrl}
                    itemType={LibraryItem.ALBUM}
                    thumbHash={album.thumbHash}
                />
            }
            description={
                album.comment ? (
                    <Spoiler hideLabel="Less" maxHeight={66} showLabel="More">
                        {replaceURLWithHTMLLinks(album.comment)}
                    </Spoiler>
                ) : undefined
            }
            eyebrow={
                <>
                    <Link to={AppRoute.LIBRARY_ALBUMS}>{releaseType || 'Album'}</Link>
                    {album.version && <span className={detail.eyebrowNote}>{album.version}</span>}
                </>
            }
            meta={facts}
            title={album.name}
        />
    );
};

// What sits behind the top follows the "Album background image" settings, as on the older page: on, the cover
// blurred (by the chosen amount); off, a wash of the cover's colour (the server's, or one worked out from it).
const AlbumGlow = ({ album }: { album: Album }) => {
    const { albumBackground, albumBackgroundBlur } = useAlbumBackground();
    const coverUrl = useItemImageUrl({
        id: album.imageId || undefined,
        imageUrl: album.imageUrl,
        itemType: LibraryItem.ALBUM,
        type: 'itemCard',
    });
    const needsColor = !albumBackground && !album.dominantColor && !!coverUrl;
    const { background } = useFastAverageColor({
        id: album.id,
        src: needsColor ? coverUrl : undefined,
        srcLoaded: needsColor,
    });

    if (albumBackground) {
        return (
            <SailGlow
                blur={albumBackgroundBlur}
                explicitStatus={album.explicitStatus}
                imageId={album.imageId}
                imageUrl={album.imageUrl}
                itemType={LibraryItem.ALBUM}
            />
        );
    }
    if (!coverUrl) return null;
    return <SailWash color={album.dominantColor || background} />;
};

// tags, labels, mood, grouping and the "open in" links, under the songs
const AlbumAbout = ({ album }: { album: Album }) => {
    const { externalLinks, lastFM, listenBrainz, musicBrainz, nativeSpotify, qobuz, spotify } =
        useExternalLinks();
    const labels = album.recordLabels ?? [];
    return (
        <>
            <section aria-label="About this album" className={styles.about}>
                <AlbumMetadataTags album={album} />
                <AlbumMetadataExternalLinks
                    albumArtist={album.albumArtistName}
                    albumName={album.name}
                    externalLinks={externalLinks}
                    lastFM={lastFM}
                    listenBrainz={listenBrainz}
                    mbzId={album.mbzId || undefined}
                    mbzReleaseGroupId={album.mbzReleaseGroupId}
                    musicBrainz={musicBrainz}
                    nativeSpotify={nativeSpotify}
                    qobuz={qobuz}
                    spotify={spotify}
                />
            </section>
            {labels.length > 0 && (
                <div className={styles.labels}>
                    {labels.map((label) => (
                        <span key={`label-${label}`}>
                            ℗{album.releaseYear ? ` ${album.releaseYear}` : ''} {label}
                        </span>
                    ))}
                </div>
            )}
        </>
    );
};

// (0.17) An album in the Sail look: a big cover beside the title over a soft glow of the cover, the songs
// (the shared song table), what else there is to know about it, and more albums by the same artist.
// The older looks keep album-detail-route.tsx's page.
export const SailAlbumDetail = () => {
    const { albumId } = useParams() as { albumId: string };
    const serverId = useCurrentServerId();
    const { data: album } = useSuspenseQuery(
        albumQueries.detail({ query: { id: albumId }, serverId }),
    );

    return (
        <AnimatedPage key={`album-detail-${albumId}`}>
            <NativeScrollArea>
                <div className={clsx(tokens.tokens, detail.stage)}>
                    <AlbumGlow album={album} />
                    <div className={styles.page}>
                        <SailAlbumTop album={album} />
                        {album.songs && album.songs.length > 0 ? (
                            <section aria-label="Songs" className={styles.songs}>
                                <AlbumDetailSongsTable sail songs={album.songs} />
                            </section>
                        ) : (
                            <p className={styles.empty}>This album has no songs on the server.</p>
                        )}
                        <AlbumAbout album={album} />
                        <MoreByArtist album={album} />
                    </div>
                </div>
            </NativeScrollArea>
        </AnimatedPage>
    );
};
