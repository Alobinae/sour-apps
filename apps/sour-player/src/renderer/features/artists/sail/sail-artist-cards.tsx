import clsx from 'clsx';
import formatDuration from 'format-duration';
import { Fragment, useMemo } from 'react';
import { generatePath, Link } from 'react-router';

import styles from './sail-artist.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import { useIsSailPhone } from '/@/renderer/features/shared/sail/use-sail-desktop';
import { useDragDrop } from '/@/renderer/hooks/use-drag-drop';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerSong } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Album, AlbumArtist, LibraryItem, Song } from '/@/shared/types/domain-types';
import { DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';
import { Play } from '/@/shared/types/types';

const albumPath = (albumId: string) => generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId });
export const artistPath = (albumArtistId: string) =>
    generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, { albumArtistId });

// ---- a cover card: an album (rounded square) or an artist (round) ----
// Right-click (or the ... button) opens the same menu as before, and a card can be dragged onto the
// queue or a playlist like the old cards.
export const AlbumCard = ({ album, routeId }: { album: Album; routeId: string }) => {
    const player = usePlayer();
    const drag = useMemo(
        () => ({
            getId: () => [album.id],
            getItem: () => [album],
            itemType: LibraryItem.ALBUM,
            operation: [DragOperation.ADD],
            target: DragTarget.ALBUM,
        }),
        [album],
    );
    const { isDragging, ref } = useDragDrop<HTMLDivElement>({ drag, isEnabled: true });
    const openMenu = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        ContextMenuController.call({ cmd: { items: [album], type: LibraryItem.ALBUM }, event: e });
    };
    const theirs = album.albumArtists.some((artist) => artist.id === routeId);
    const sub =
        [album.releaseYear, theirs ? null : album.albumArtistName].filter(Boolean).join(' · ') ||
        'Album';
    const to = albumPath(album.id);
    return (
        <div
            className={clsx(styles.card, isDragging && styles.dragging)}
            onContextMenu={openMenu}
            ref={ref}
        >
            <div className={styles.coverWrap}>
                <Link
                    aria-label={`Open ${album.name}`}
                    className={styles.cover}
                    draggable={false}
                    state={{ item: album }}
                    to={to}
                >
                    <ItemImage
                        blurHash={album.blurHash}
                        className={styles.coverImage}
                        containerClassName={styles.coverImage}
                        draggable={false}
                        explicitStatus={album.explicitStatus}
                        id={album.imageId}
                        itemType={LibraryItem.ALBUM}
                        serverId={album._serverId}
                        src={album.imageUrl}
                        thumbHash={album.thumbHash}
                        type="itemCard"
                    />
                </Link>
                <button
                    aria-label={`More for ${album.name}`}
                    className={styles.cardMore}
                    onClick={openMenu}
                    title="More"
                    type="button"
                >
                    <Icon icon="ellipsisHorizontal" size="md" />
                </button>
                <button
                    aria-label={`Play ${album.name}`}
                    className={styles.play}
                    onClick={() =>
                        player.addToQueueByFetch(
                            album._serverId,
                            [album.id],
                            LibraryItem.ALBUM,
                            Play.NOW,
                        )
                    }
                    title={`Play ${album.name}`}
                    type="button"
                >
                    <Icon icon="mediaPlay" size="lg" />
                </button>
            </div>
            <div className={styles.cardText}>
                <Link
                    className={styles.cardTitle}
                    draggable={false}
                    state={{ item: album }}
                    title={album.name}
                    to={to}
                >
                    {album.name}
                </Link>
                <span className={styles.cardSub}>{sub}</span>
            </div>
        </div>
    );
};

export const ArtistCard = ({ artist }: { artist: AlbumArtist }) => {
    const player = usePlayer();
    const drag = useMemo(
        () => ({
            getId: () => [artist.id],
            getItem: () => [artist],
            itemType: LibraryItem.ALBUM_ARTIST,
            operation: [DragOperation.ADD],
            target: DragTarget.ALBUM,
        }),
        [artist],
    );
    const { isDragging, ref } = useDragDrop<HTMLDivElement>({ drag, isEnabled: true });
    const openMenu = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        ContextMenuController.call({
            cmd: { items: [artist], type: LibraryItem.ALBUM_ARTIST },
            event: e,
        });
    };
    const to = artistPath(artist.id);
    return (
        <div
            className={clsx(styles.card, styles.artistCard, isDragging && styles.dragging)}
            onContextMenu={openMenu}
            ref={ref}
        >
            <div className={styles.coverWrap}>
                <Link
                    aria-label={`Open ${artist.name}`}
                    className={clsx(styles.cover, styles.round)}
                    draggable={false}
                    state={{ item: artist }}
                    to={to}
                >
                    <ItemImage
                        className={styles.coverImage}
                        containerClassName={styles.coverImage}
                        draggable={false}
                        id={artist.imageId}
                        itemType={LibraryItem.ALBUM_ARTIST}
                        serverId={artist._serverId}
                        src={artist.imageUrl}
                        type="itemCard"
                    />
                </Link>
                <button
                    aria-label={`More for ${artist.name}`}
                    className={styles.cardMore}
                    onClick={openMenu}
                    title="More"
                    type="button"
                >
                    <Icon icon="ellipsisHorizontal" size="md" />
                </button>
                <button
                    aria-label={`Play ${artist.name}`}
                    className={styles.play}
                    onClick={() =>
                        player.addToQueueByFetch(
                            artist._serverId,
                            [artist.id],
                            LibraryItem.ALBUM_ARTIST,
                            Play.NOW,
                        )
                    }
                    title={`Play ${artist.name}`}
                    type="button"
                >
                    <Icon icon="mediaPlay" size="lg" />
                </button>
            </div>
            <div className={styles.cardText}>
                <Link
                    className={styles.cardTitle}
                    draggable={false}
                    state={{ item: artist }}
                    title={artist.name}
                    to={to}
                >
                    {artist.name}
                </Link>
                <span className={styles.cardSub}>Artist</span>
            </div>
        </div>
    );
};

// ---- song rows: cover, title over artists, album, heart, time ----
// Double-click a row (or its play button) to play the list from that song; right-click for the song menu;
// drag a row onto the queue or a playlist. (0.17) On a phone a tap plays and a long-press opens the menu.
const SongRow = ({
    index,
    onPlay,
    phone,
    playing,
    showFavorites,
    song,
}: {
    index: number;
    onPlay: (song: Song) => void;
    phone: boolean;
    playing: boolean;
    showFavorites: boolean;
    song: Song;
}) => {
    const setFavorite = useSetFavorite();
    const drag = useMemo(
        () => ({
            getId: () => [song.id],
            getItem: () => [song],
            itemType: LibraryItem.SONG,
            operation: [DragOperation.ADD],
            target: DragTarget.SONG,
        }),
        [song],
    );
    const { isDragging, ref } = useDragDrop<HTMLLIElement>({ drag, isEnabled: !phone });
    const openMenu = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        ContextMenuController.call({ cmd: { items: [song], type: LibraryItem.SONG }, event: e });
    };
    const artists = song.artists?.length ? song.artists : song.albumArtists;
    return (
        <li
            className={clsx(
                styles.row,
                playing && styles.rowPlaying,
                isDragging && styles.dragging,
            )}
            onClick={(e) => {
                if (!phone || (e.target as HTMLElement).closest('a, button')) return;
                onPlay(song);
            }}
            onContextMenu={openMenu}
            onDoubleClick={(e) => {
                if (phone || (e.target as HTMLElement).closest('a, button')) return;
                onPlay(song);
            }}
            ref={ref}
        >
            <span className={styles.rowIndex}>
                <span className={styles.rowNumber}>
                    {playing ? <Icon color="primary" icon="audioLines" size="md" /> : index + 1}
                </span>
                <button
                    aria-label={`Play ${song.name}`}
                    className={styles.rowPlay}
                    onClick={() => onPlay(song)}
                    title="Play"
                    type="button"
                >
                    <Icon icon="mediaPlay" size="sm" />
                </button>
            </span>
            <span className={styles.rowCover}>
                <ItemImage
                    className={styles.coverImage}
                    containerClassName={styles.coverImage}
                    draggable={false}
                    explicitStatus={song.explicitStatus}
                    id={song.imageId}
                    itemType={LibraryItem.SONG}
                    serverId={song._serverId}
                    src={song.imageUrl}
                    type="table"
                />
            </span>
            <span className={styles.rowText}>
                <span className={styles.rowTitle} title={song.name}>
                    {song.name}
                </span>
                <span className={styles.rowArtists}>
                    {artists?.length
                        ? artists.map((artist, i) => (
                              <Fragment key={`${artist.id}-${i}`}>
                                  {i > 0 && ', '}
                                  {artist.id ? (
                                      <Link draggable={false} to={artistPath(artist.id)}>
                                          {artist.name}
                                      </Link>
                                  ) : (
                                      artist.name
                                  )}
                              </Fragment>
                          ))
                        : song.artistName}
                </span>
            </span>
            <span className={styles.rowAlbum}>
                {song.albumId ? (
                    <Link draggable={false} title={song.album || ''} to={albumPath(song.albumId)}>
                        {song.album}
                    </Link>
                ) : (
                    song.album
                )}
            </span>
            {showFavorites ? (
                <button
                    aria-label={
                        song.userFavorite
                            ? `Take ${song.name} out of your favorites`
                            : `Add ${song.name} to your favorites`
                    }
                    aria-pressed={song.userFavorite}
                    className={clsx(styles.rowHeart, song.userFavorite && styles.on)}
                    onClick={() =>
                        setFavorite(song._serverId, [song.id], LibraryItem.SONG, !song.userFavorite)
                    }
                    type="button"
                >
                    <Icon
                        fill={song.userFavorite ? 'primary' : undefined}
                        icon="favorite"
                        size="md"
                    />
                </button>
            ) : (
                <span />
            )}
            <span className={styles.rowTime}>
                {typeof song.duration === 'number' ? formatDuration(song.duration) : ''}
            </span>
            <button
                aria-label={`More for ${song.name}`}
                className={styles.rowMore}
                onClick={openMenu}
                title="More"
                type="button"
            >
                <Icon icon="ellipsisHorizontal" size="md" />
            </button>
        </li>
    );
};

export const SongRows = ({
    onPlay,
    showFavorites,
    songs,
}: {
    onPlay: (song: Song) => void;
    showFavorites: boolean;
    songs: Song[];
}) => {
    const currentId = usePlayerSong()?.id;
    const phone = useIsSailPhone();
    return (
        <ol className={styles.rows}>
            {songs.map((song, i) => (
                <SongRow
                    index={i}
                    key={`${song.id}-${i}`}
                    onPlay={onPlay}
                    phone={phone}
                    playing={song.id === currentId}
                    showFavorites={showFavorites}
                    song={song}
                />
            ))}
        </ol>
    );
};

export const RowPlaceholders = ({ count = 5 }: { count?: number }) => (
    <div aria-hidden className={styles.rows}>
        {Array.from({ length: count }, (_, i) => (
            <div className={styles.rowPlaceholder} key={i} />
        ))}
    </div>
);
