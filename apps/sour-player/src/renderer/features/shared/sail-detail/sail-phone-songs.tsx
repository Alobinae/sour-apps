import type { MouseEvent } from 'react';

import clsx from 'clsx';
import formatDuration from 'format-duration';
import { memo, useMemo, useState } from 'react';

import styles from './sail-phone-songs.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    CLIENT_SIDE_SONG_FILTERS,
    ListSortByDropdownControlled,
} from '/@/renderer/features/shared/components/list-sort-by-dropdown';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import { searchLibraryItems } from '/@/renderer/features/shared/utils';
import { usePlayerSong, useShowFavorites } from '/@/renderer/store';
import { sortSongList } from '/@/shared/api/utils';
import { Icon } from '/@/shared/components/icon/icon';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { LibraryItem, Song, SongListSort, SortOrder } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

/*
 * (0.17) A Sail song list for phones (an album's songs): one row per song with the track number (or the cover),
 * the title over the artist and the length, a heart and a "…". A tap plays the list from that song, a
 * long-press (or the "…") opens the song's menu. Above it, finding a song and the sort, like the computer
 * page's bar. Computers draw the Sail song table instead.
 */

interface Disc {
    number: number;
    subtitle: null | string;
}

interface SailPhoneSongsProps {
    // an album with more than one disc: a heading over each disc's songs (in the album's own order)
    discs?: boolean;
    // the track number instead of the cover (an album: every song has the same cover)
    numbered?: boolean;
    songs: Song[];
}

export const SailPhoneSongs = ({ discs, numbered, songs }: SailPhoneSongsProps) => {
    const player = usePlayer();
    const showFavorites = useShowFavorites();
    const currentId = usePlayerSong()?.id;
    const [search, setSearch] = useState('');
    const [debouncedSearch] = useDebouncedValue(search, 250);
    const [sortBy, setSortBy] = useState<SongListSort>(SongListSort.ID);
    const [sortOrder, setSortOrder] = useState<SortOrder>(SortOrder.ASC);

    const shown = useMemo(
        () =>
            sortSongList(
                searchLibraryItems(songs, debouncedSearch, LibraryItem.SONG),
                sortBy,
                sortOrder,
            ),
        [songs, debouncedSearch, sortBy, sortOrder],
    );

    // the album's own order, nothing searched: the songs under their disc's heading
    const groups = useMemo(() => {
        const rows = shown.map((song, at) => ({ at, song }));
        const plain: { disc: Disc | null; rows: typeof rows }[] = [{ disc: null, rows }];
        if (!discs || debouncedSearch?.trim() || sortBy !== SongListSort.ID) return plain;
        if (new Set(shown.map((song) => song.discNumber)).size < 2) return plain;
        const out: { disc: Disc; rows: typeof rows }[] = [];
        for (const row of rows) {
            const last = out[out.length - 1];
            if (last && last.disc.number === row.song.discNumber) last.rows.push(row);
            else
                out.push({
                    disc: { number: row.song.discNumber, subtitle: row.song.discSubtitle },
                    rows: [row],
                });
        }
        return out;
    }, [discs, debouncedSearch, shown, sortBy]);

    const play = (song: Song) => player.addToQueueByData(shown, Play.NOW, song.id);
    const sortLabel =
        CLIENT_SIDE_SONG_FILTERS.find((filter) => filter.value === sortBy)?.name || 'Sort';
    const ascending = sortOrder === SortOrder.ASC;

    return (
        <div className={styles.root}>
            {songs.length > 1 && (
                <div className={styles.bar}>
                    <label className={styles.find}>
                        <Icon icon="search" size="md" />
                        <input
                            aria-label="Find a song"
                            enterKeyHint="search"
                            onChange={(event) => setSearch(event.currentTarget.value)}
                            placeholder="Find a song"
                            spellCheck={false}
                            type="text"
                            value={search}
                        />
                        {search && (
                            <button
                                aria-label="Clear the search"
                                className={styles.findClear}
                                onClick={() => setSearch('')}
                                type="button"
                            >
                                <Icon icon="x" size="sm" />
                            </button>
                        )}
                    </label>
                    <ListSortByDropdownControlled
                        filters={CLIENT_SIDE_SONG_FILTERS}
                        itemType={LibraryItem.SONG}
                        setSortBy={(value) => setSortBy(value as SongListSort)}
                        sortBy={sortBy}
                        target={
                            <button
                                className={clsx(tokens.pill, styles.barPill)}
                                title="Sort by"
                                type="button"
                            >
                                <Icon icon="sort" size="sm" />
                                <span className={styles.barLabel}>{sortLabel}</span>
                            </button>
                        }
                    />
                    <button
                        aria-label={
                            ascending ? 'Ascending, turn around' : 'Descending, turn around'
                        }
                        className={clsx(tokens.pill, styles.barRound)}
                        onClick={() => setSortOrder(ascending ? SortOrder.DESC : SortOrder.ASC)}
                        type="button"
                    >
                        <Icon icon={ascending ? 'sortAsc' : 'sortDesc'} size="md" />
                    </button>
                </div>
            )}
            {shown.length === 0 ? (
                <p className={styles.none}>No songs match your search.</p>
            ) : (
                groups.map((group) => (
                    <section
                        aria-label={group.disc ? `Disc ${group.disc.number}` : undefined}
                        className={styles.group}
                        key={group.disc ? `disc-${group.disc.number}` : 'songs'}
                    >
                        {group.disc && (
                            <h3 className={styles.disc}>
                                <Icon className={styles.discIcon} icon="disc" size="md" />
                                <span>Disc {group.disc.number}</span>
                                {group.disc.subtitle && (
                                    <span className={styles.discSub}>{group.disc.subtitle}</span>
                                )}
                            </h3>
                        )}
                        <ol className={styles.rows}>
                            {group.rows.map(({ at, song }) => (
                                <PhoneSongRow
                                    index={at}
                                    key={`${song.id}-${at}`}
                                    numbered={!!numbered}
                                    onPlay={play}
                                    playing={song.id === currentId}
                                    showFavorites={showFavorites}
                                    song={song}
                                />
                            ))}
                        </ol>
                    </section>
                ))
            )}
        </div>
    );
};

const artistNames = (song: Song) => {
    const artists = song.artists?.length ? song.artists : song.albumArtists;
    return artists?.length ? artists.map((artist) => artist.name).join(', ') : song.artistName;
};

const PhoneSongRow = memo(
    ({
        index,
        numbered,
        onPlay,
        playing,
        showFavorites,
        song,
    }: {
        index: number;
        numbered: boolean;
        onPlay: (song: Song) => void;
        playing: boolean;
        showFavorites: boolean;
        song: Song;
    }) => {
        const setFavorite = useSetFavorite();
        const openMenu = (event: MouseEvent<HTMLElement>) => {
            event.preventDefault();
            event.stopPropagation();
            ContextMenuController.call({
                cmd: { items: [song], type: LibraryItem.SONG },
                event,
            });
        };
        const length = typeof song.duration === 'number' ? formatDuration(song.duration) : '';
        const artists = artistNames(song);
        return (
            <li className={clsx(styles.row, playing && styles.playing)} onContextMenu={openMenu}>
                <button className={styles.main} onClick={() => onPlay(song)} type="button">
                    {numbered ? (
                        <span aria-hidden className={styles.number}>
                            {playing ? (
                                <Icon color="primary" icon="audioLines" size="md" />
                            ) : (
                                song.trackNumber || index + 1
                            )}
                        </span>
                    ) : (
                        <span className={styles.cover}>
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
                    )}
                    <span className={styles.text}>
                        <span className={styles.title}>{song.name}</span>
                        <span className={styles.sub}>
                            {[artists, length].filter(Boolean).join(' · ')}
                        </span>
                    </span>
                </button>
                {showFavorites && (
                    <button
                        aria-label={
                            song.userFavorite
                                ? `Take ${song.name} out of your favorites`
                                : `Add ${song.name} to your favorites`
                        }
                        aria-pressed={song.userFavorite}
                        className={clsx(styles.icon, song.userFavorite && styles.on)}
                        onClick={() =>
                            setFavorite(
                                song._serverId,
                                [song.id],
                                LibraryItem.SONG,
                                !song.userFavorite,
                            )
                        }
                        type="button"
                    >
                        <Icon
                            fill={song.userFavorite ? 'primary' : undefined}
                            icon="favorite"
                            size="md"
                        />
                    </button>
                )}
                <button
                    aria-label={`More for ${song.name}`}
                    className={styles.icon}
                    onClick={openMenu}
                    type="button"
                >
                    <Icon icon="ellipsisHorizontal" size="md" />
                </button>
            </li>
        );
    },
);

PhoneSongRow.displayName = 'PhoneSongRow';
