import { useQuery, useQueryClient, UseSuspenseQueryResult } from '@tanstack/react-query';
import clsx from 'clsx';
import { forwardRef, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import styles from './sail-artist.module.css';

import { queryKeys } from '/@/renderer/api/query-keys';
import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { getArtistAlbumsGrouped } from '/@/renderer/features/artists/hooks/use-artist-albums-grouped';
import { useDeleteArtistImage } from '/@/renderer/features/artists/mutations/delete-artist-image-mutation';
import { useUploadArtistImage } from '/@/renderer/features/artists/mutations/upload-artist-image-mutation';
import { plural, SectionPlay } from '/@/renderer/features/artists/sail/sail-artist-bits';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { useIsPlayerFetching, usePlayer } from '/@/renderer/features/player/context/player-context';
import { LONG_PRESS_PLAY_BEHAVIOR } from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonClick } from '/@/renderer/features/shared/hooks/use-play-button-click';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import { useSetRating } from '/@/renderer/features/shared/hooks/use-set-rating';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { useFollowToggle } from '/@/renderer/features/sour/components/song-actions';
import { useAppStore, useCurrentServer, useShowFavorites, useShowRatings } from '/@/renderer/store';
import {
    useArtistRadioCount,
    useArtistReleaseTypeItems,
    useExternalLinks,
    usePlayButtonBehavior,
} from '/@/renderer/store/settings.store';
import { formatDurationString } from '/@/renderer/utils';
import { sanitize } from '/@/renderer/utils/sanitize';
import { hasFeature, sortAlbumList } from '/@/shared/api/utils';
import { FileButton } from '/@/shared/components/file-button/file-button';
import { Icon } from '/@/shared/components/icon/icon';
import { Rating } from '/@/shared/components/rating/rating';
import {
    AlbumArtist,
    AlbumListResponse,
    LibraryItem,
    ServerType,
    Song,
} from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';
import { Play } from '/@/shared/types/types';

// ---- the short bio: three lines, "More" opens the rest ----
const Bio = ({ html }: { html: string }) => {
    const ref = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [long, setLong] = useState(false);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el || open) return;
        const check = () => setLong(el.scrollHeight > el.clientHeight + 2);
        check();
        const observer = new ResizeObserver(check);
        observer.observe(el);
        return () => observer.disconnect();
    }, [html, open]);
    return (
        <div className={styles.bio}>
            <div
                className={clsx(
                    styles.bioText,
                    open && styles.bioOpen,
                    long && !open && styles.bioFade,
                )}
                dangerouslySetInnerHTML={{ __html: html }}
                ref={ref}
            />
            {(long || open) && (
                <button
                    aria-expanded={open}
                    className={styles.bioToggle}
                    onClick={() => setOpen((value) => !value)}
                    type="button"
                >
                    {open ? 'Less' : 'More'}
                </button>
            )}
        </div>
    );
};

interface Site {
    href: string;
    icon: 'brandLastfm' | 'brandListenBrainz' | 'brandMusicBrainz' | 'brandQobuz' | 'brandSpotify';
    label: string;
    native?: boolean;
}

// ---- the links under the buttons: the artist's other pages, then the music sites (Settings > External links) ----
const ArtistLinks = ({
    discographyLink,
    mbzId,
    name,
    songsLink,
}: {
    discographyLink: string;
    mbzId?: null | string;
    name: string;
    songsLink: string;
}) => {
    const { t } = useTranslation();
    const { externalLinks, lastFM, listenBrainz, musicBrainz, nativeSpotify, qobuz, spotify } =
        useExternalLinks();
    const query = encodeURIComponent(name);
    const sites: Site[] = [];
    if (externalLinks) {
        if (lastFM)
            sites.push({
                href: `https://www.last.fm/music/${query}`,
                icon: 'brandLastfm',
                label: t('action.openIn.lastfm'),
            });
        if (musicBrainz && mbzId)
            sites.push({
                href: `https://musicbrainz.org/artist/${mbzId}`,
                icon: 'brandMusicBrainz',
                label: t('action.openIn.musicbrainz'),
            });
        if (listenBrainz && (mbzId || name))
            sites.push({
                href: mbzId
                    ? `https://listenbrainz.org/artist/${mbzId}`
                    : `https://listenbrainz.org/search/?search_term=${query}`,
                icon: 'brandListenBrainz',
                label: t('action.openIn.listenbrainz'),
            });
        if (qobuz && name)
            sites.push({
                href: `https://www.qobuz.com/us-en/search/artists/${query}`,
                icon: 'brandQobuz',
                label: t('action.openIn.qobuz'),
            });
        if (spotify)
            sites.push({
                href: nativeSpotify
                    ? `spotify:search:${query}`
                    : `https://open.spotify.com/search/${query}`,
                icon: 'brandSpotify',
                label: t('action.openIn.spotify'),
                native: nativeSpotify,
            });
    }
    return (
        <div className={styles.links}>
            <Link className={styles.linkPill} to={discographyLink}>
                <Icon icon="album" size="sm" />
                Discography
            </Link>
            <Link className={styles.linkPill} to={songsLink}>
                <Icon icon="itemSong" size="sm" />
                All songs
            </Link>
            {sites.length > 0 && <span aria-hidden className={styles.linkGap} />}
            {sites.map((site) => (
                <a
                    aria-label={site.label}
                    className={styles.site}
                    href={site.href}
                    key={site.icon}
                    rel="noopener noreferrer"
                    target={site.native ? undefined : '_blank'}
                    title={site.label}
                >
                    <Icon icon={site.icon} size="lg" />
                </a>
            ))}
        </div>
    );
};

// the round picture; on servers that allow it, hover for "change / remove picture", or drop an image on it
const ArtistPhoto = ({ artist }: { artist: AlbumArtist }) => {
    const server = useCurrentServer();
    const upload = useUploadArtistImage({});
    const remove = useDeleteArtistImage({});
    const [dropping, setDropping] = useState(false);
    const canUpload = hasFeature(server, ServerFeature.ARTIST_IMAGE_UPLOAD) && !!artist._serverId;

    const uploadFile = async (file: File | null) => {
        if (!file || !artist._serverId) return;
        const buffer = await file.arrayBuffer();
        upload.mutate({
            apiClientProps: { serverId: artist._serverId },
            body: { image: new Uint8Array(buffer) },
            query: { id: artist.id },
        });
    };

    const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

    return (
        <div
            className={clsx(styles.photoWrap, dropping && styles.photoDrop)}
            onDragLeave={(e) => {
                // (moving over the picture's own buttons isn't leaving it)
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
            }}
            onDragOver={(e) => {
                if (!canUpload || !hasFiles(e)) return;
                e.preventDefault();
                setDropping(true);
            }}
            onDrop={(e) => {
                if (!canUpload || !hasFiles(e)) return;
                e.preventDefault();
                setDropping(false);
                const file = Array.from(e.dataTransfer.files).find((f) =>
                    f.type.startsWith('image/'),
                );
                void uploadFile(file ?? null);
            }}
        >
            <div className={styles.photo}>
                <ItemImage
                    blurHash={artist.blurHash}
                    className={styles.coverImage}
                    containerClassName={styles.coverImage}
                    draggable={false}
                    fetchPriority="high"
                    id={artist.imageId}
                    itemType={LibraryItem.ALBUM_ARTIST}
                    serverId={artist._serverId}
                    src={artist.imageUrl}
                    thumbHash={artist.thumbHash}
                    type="header"
                />
            </div>
            {canUpload && (
                <div className={styles.photoTools}>
                    <FileButton accept="image/*" onChange={(file) => void uploadFile(file)}>
                        {(props) => (
                            <button
                                {...props}
                                aria-label="Change the picture"
                                className={styles.photoTool}
                                title="Change the picture (or drop an image here)"
                                type="button"
                            >
                                <Icon icon="uploadImage" size="md" />
                            </button>
                        )}
                    </FileButton>
                    {artist.uploadedImage && (
                        <button
                            aria-label="Remove the picture"
                            className={styles.photoTool}
                            onClick={() =>
                                remove.mutate({
                                    apiClientProps: { serverId: artist._serverId },
                                    query: { id: artist.id },
                                })
                            }
                            title="Remove the picture"
                            type="button"
                        >
                            <Icon icon="delete" size="md" />
                        </button>
                    )}
                </div>
            )}
        </div>
    );
};

interface HeroProps {
    albumsQuery: UseSuspenseQueryResult<AlbumListResponse, Error>;
    artist: AlbumArtist;
    discographyLink: string;
    routeId: string;
    showBio: boolean;
    songsLink: string;
}

// ---- the top of the artist page: the picture, the name, the counts, the bio and the buttons ----
export const SailArtistHero = forwardRef<HTMLDivElement, HeroProps>(
    ({ albumsQuery, artist, discographyLink, routeId, showBio, songsLink }, ref) => {
        const { t } = useTranslation();
        const server = useCurrentServer();
        const queryClient = useQueryClient();
        const { addToQueueByData, addToQueueByFetch } = usePlayer();
        const fetching = useIsPlayerFetching();
        const playButtonBehavior = usePlayButtonBehavior();
        const releaseTypeItems = useArtistReleaseTypeItems();
        const radioCount = useArtistRadioCount();
        const sort = useAppStore((state) => state.albumArtistDetailSort);
        const showFavorites = useShowFavorites();
        const showRatings = useShowRatings() && artist._serverType === ServerType.NAVIDROME;
        const setFavorite = useSetFavorite();
        const setRating = useSetRating();
        const follow = useFollowToggle(artist.name);

        const info = useQuery({
            ...artistsQueries.albumArtistInfo({
                query: { id: routeId, limit: 10 },
                serverId: server?.id,
            }),
            enabled: Boolean(server?.id && routeId && showBio),
        });
        const biography = showBio ? info.data?.biography || artist.biography : null;

        // everything of theirs, in the order the page shows it (as the old page's Play did)
        const play = (type?: Play) => {
            if (!server?.id) return;
            const sorted = sortAlbumList(
                albumsQuery.data?.items || [],
                sort.sortBy,
                sort.sortOrder,
            );
            const { flatSortedAlbums } = getArtistAlbumsGrouped(
                sorted,
                routeId,
                sort.groupingType,
                releaseTypeItems,
                t,
            );
            const ids = flatSortedAlbums.map((album) => album.id);
            if (!ids.length) return;
            const theirs = (song: Song) =>
                song.albumArtists.some((a) => a.id === routeId) ||
                song.artists.some((a) => a.id === routeId);
            addToQueueByFetch(server.id, ids, LibraryItem.ALBUM, type || playButtonBehavior, {
                filter: theirs,
            });
        };
        const playNow = usePlayButtonClick({
            onClick: () => play(Play.NOW),
            onLongPress: () => play(LONG_PRESS_PLAY_BEHAVIOR[Play.NOW]),
        });

        const radio = async () => {
            if (!server?.id) return;
            try {
                const songs = await queryClient.fetchQuery({
                    ...songsQueries.artistRadio({
                        query: { artistId: routeId, count: radioCount },
                        serverId: server.id,
                    }),
                    queryKey: queryKeys.player.fetch({ artistId: routeId }),
                });
                if (songs?.length) addToQueueByData(songs, Play.NOW);
            } catch (error) {
                console.error('Failed to load artist radio:', error);
            }
        };

        const openMenu = (e: React.MouseEvent) => {
            e.preventDefault();
            ContextMenuController.call({
                cmd: { items: [artist], type: LibraryItem.ALBUM_ARTIST },
                event: e,
            });
        };

        const rate = (rating: number) =>
            setRating(
                artist._serverId,
                [artist.id],
                LibraryItem.ALBUM_ARTIST,
                artist.userRating === rating ? 0 : rating,
            );

        const counts = [
            artist.albumCount != null && plural(artist.albumCount, 'album'),
            artist.songCount != null && plural(artist.songCount, 'song'),
            artist.duration != null && artist.duration > 0 && formatDurationString(artist.duration),
        ].filter((item): item is string => !!item);

        return (
            <header className={styles.hero} onContextMenu={openMenu} ref={ref}>
                <ArtistPhoto artist={artist} />
                <div className={styles.info}>
                    <span className={styles.eyebrow}>Artist</span>
                    <h1 className={styles.name} title={artist.name}>
                        {artist.name}
                    </h1>
                    {counts.length > 0 && (
                        <div className={styles.meta}>
                            {counts.map((count, i) => (
                                <span key={count}>
                                    {i > 0 && (
                                        <span aria-hidden className={styles.dot}>
                                            ·
                                        </span>
                                    )}
                                    {count}
                                </span>
                            ))}
                        </div>
                    )}
                    {biography && <Bio html={sanitize(biography)} />}
                    <div className={styles.actions}>
                        <button
                            className={clsx(tokens.pill, tokens.primary)}
                            title={t('player.holdToShuffle')}
                            type="button"
                            {...playNow.handlers}
                            {...playNow.props}
                        >
                            <Icon icon="mediaPlay" size="md" />
                            Play all
                        </button>
                        <button
                            className={clsx(tokens.pill, styles.bigPill)}
                            disabled={fetching}
                            onClick={() => play(Play.SHUFFLE)}
                            type="button"
                        >
                            <Icon icon="mediaShuffle" size="sm" />
                            Shuffle
                        </button>
                        {/* Play next and Add to queue, in the page's order too */}
                        <SectionPlay disabled={fetching} nextAndLast onPlay={play} />
                        {showFavorites && (
                            <button
                                aria-label={
                                    artist.userFavorite
                                        ? `Take ${artist.name} out of your favorites`
                                        : `Add ${artist.name} to your favorites`
                                }
                                aria-pressed={artist.userFavorite}
                                className={clsx(
                                    tokens.iconButton,
                                    styles.roundButton,
                                    artist.userFavorite && styles.on,
                                )}
                                onClick={() =>
                                    setFavorite(
                                        artist._serverId,
                                        [artist.id],
                                        LibraryItem.ALBUM_ARTIST,
                                        !artist.userFavorite,
                                    )
                                }
                                title={
                                    artist.userFavorite ? 'In your favorites' : 'Add to favorites'
                                }
                                type="button"
                            >
                                <Icon
                                    fill={artist.userFavorite ? 'primary' : undefined}
                                    icon="favorite"
                                    size="lg"
                                />
                            </button>
                        )}
                        <button
                            className={clsx(tokens.pill, styles.bigPill)}
                            disabled={fetching}
                            onClick={() => void radio()}
                            title="Play songs like theirs"
                            type="button"
                        >
                            <Icon
                                animate={fetching ? 'spin' : undefined}
                                icon={fetching ? 'spinner' : 'radio'}
                                size="sm"
                            />
                            {t('player.artistRadio')}
                        </button>
                        {follow.available && (
                            <button
                                aria-pressed={follow.followed}
                                className={clsx(tokens.pill, styles.bigPill)}
                                onClick={follow.toggle}
                                title="Hermes Music downloads their new releases by themselves"
                                type="button"
                            >
                                <Icon icon={follow.followed ? 'check' : 'add'} size="sm" />
                                {follow.followed ? 'Following' : 'Follow'}
                            </button>
                        )}
                        <button
                            aria-label="More"
                            className={clsx(tokens.iconButton, styles.roundButton)}
                            onClick={openMenu}
                            title="More"
                            type="button"
                        >
                            <Icon icon="ellipsisHorizontal" size="lg" />
                        </button>
                        {showRatings && (
                            <Rating
                                className={styles.rating}
                                onChange={rate}
                                size="md"
                                value={artist.userRating || 0}
                            />
                        )}
                    </div>
                    <ArtistLinks
                        discographyLink={discographyLink}
                        mbzId={artist.mbz}
                        name={artist.name}
                        songsLink={songsLink}
                    />
                </div>
            </header>
        );
    },
);

SailArtistHero.displayName = 'SailArtistHero';
