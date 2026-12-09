import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';

import styles from './sail-artist.module.css';

import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import {
    Choice,
    SearchPill,
    SectionPlay,
} from '/@/renderer/features/artists/sail/sail-artist-bits';
import { RowPlaceholders, SongRows } from '/@/renderer/features/artists/sail/sail-artist-cards';
import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    CLIENT_SIDE_SONG_FILTERS,
    ListSortByDropdownControlled,
} from '/@/renderer/features/shared/components/list-sort-by-dropdown';
import { searchLibraryItems } from '/@/renderer/features/shared/utils';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useAppStore,
    useCurrentServer,
    useCurrentServerId,
    useShowFavorites,
    useShowRatings,
} from '/@/renderer/store';
import { sortSongList } from '/@/shared/api/utils';
import { Icon } from '/@/shared/components/icon/icon';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import {
    LibraryItem,
    ServerType,
    Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

const SHORT = 5;
const LONG = 10;

// the rows of a song section: five, ten with "Show more", or every match while searching
const SectionRows = ({
    emptyNote,
    loading,
    queue,
    searching,
}: {
    emptyNote: string;
    loading: boolean;
    queue: Song[];
    searching: boolean;
}) => {
    const player = usePlayer();
    const showFavorites = useShowFavorites();
    const [more, setMore] = useState(false);
    if (loading) return <RowPlaceholders />;
    if (!queue.length) return <p className={styles.note}>{emptyNote}</p>;
    const shown = searching ? queue : queue.slice(0, more ? LONG : SHORT);
    return (
        <>
            <SongRows
                onPlay={(song) => player.addToQueueByData(queue, Play.NOW, song.id)}
                showFavorites={showFavorites}
                songs={shown}
            />
            {!searching && queue.length > SHORT && (
                <button
                    className={clsx(tokens.pill, styles.moreToggle)}
                    onClick={() => setMore((open) => !open)}
                    type="button"
                >
                    {more ? 'Show less' : 'Show more'}
                </button>
            )}
        </>
    );
};

// ---- Top songs: the most played songs (everyone's or yours), the first five here, the rest on their page ----
export const SailTopSongs = ({ artistName, routeId }: { artistName: string; routeId: string }) => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const serverId = useCurrentServerId();
    const player = usePlayer();
    const [search, setSearch] = useState('');
    const [debouncedSearch] = useDebouncedValue(search, 300);
    // shared with the old page and the Top songs page
    const [kind, setKind] = useLocalStorage<'community' | 'personal'>({
        defaultValue: 'community',
        key: 'album-artist-top-songs-query-type',
    });

    const canStart = server?.type === ServerType.JELLYFIN || !!artistName;
    const community = useQuery({
        ...artistsQueries.topSongs({
            query: { artist: artistName, artistId: routeId, type: 'community' },
            serverId,
        }),
        enabled: canStart,
    });
    const personal = useQuery({
        ...artistsQueries.topSongs({
            query: { artist: artistName, artistId: routeId, type: 'personal' },
            serverId,
        }),
        enabled: canStart,
    });
    const active = kind === 'personal' ? personal : community;
    const songs = useMemo(() => active.data?.items ?? [], [active.data?.items]);
    const queue = useMemo(
        () => searchLibraryItems(songs, debouncedSearch, LibraryItem.SONG),
        [songs, debouncedSearch],
    );

    const checking = community.isLoading || personal.isLoading;
    const loading = active.isLoading || (!active.data && !active.isError);
    const any = !!community.data?.items?.length || !!personal.data?.items?.length;
    if (!canStart || (!checking && !any)) return null;

    return (
        <section aria-label={t('page.albumArtistDetail.topSongs')} className={styles.section}>
            <div className={styles.head}>
                <h2 className={tokens.sectionTitle}>{t('page.albumArtistDetail.topSongs')}</h2>
                <div className={styles.headTools}>
                    <SectionPlay
                        disabled={loading || !songs.length}
                        onPlay={(type) => {
                            if (songs.length) player.addToQueueByData(songs, type);
                        }}
                    />
                    {songs.length > 0 && (
                        <Link
                            className={tokens.pill}
                            to={generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_TOP_SONGS, {
                                albumArtistId: routeId,
                            })}
                        >
                            See all
                        </Link>
                    )}
                </div>
            </div>
            <div className={styles.subRow}>
                <Choice
                    label="Whose plays"
                    onChange={setKind}
                    options={[
                        {
                            label: t('page.albumArtistDetail.topSongsCommunity'),
                            value: 'community',
                        },
                        { label: t('page.albumArtistDetail.topSongsPersonal'), value: 'personal' },
                    ]}
                    value={kind}
                />
                {/* (kept while a search is typed, so a shorter list can still be cleared) */}
                {(songs.length > SHORT || !!search) && (
                    <SearchPill label="Search top songs" onChange={setSearch} value={search} />
                )}
            </div>
            <SectionRows
                emptyNote={
                    debouncedSearch
                        ? 'No top songs match your search.'
                        : kind === 'personal'
                          ? "You haven't played their songs yet."
                          : 'No top songs yet.'
                }
                loading={loading}
                queue={queue}
                searching={!!debouncedSearch}
            />
        </section>
    );
};

// ---- Favorite songs: the songs of theirs you hearted (or rated) ----
export const SailFavoriteSongs = ({ routeId }: { routeId: string }) => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const serverId = useCurrentServerId();
    const player = usePlayer();
    const showFavorites = useShowFavorites();
    const showRatings = useShowRatings();
    const canShowRatings = showRatings && server?.type !== ServerType.JELLYFIN;
    const [search, setSearch] = useState('');
    const [debouncedSearch] = useDebouncedValue(search, 300);
    // shared with the old page and the Favorite songs page
    const [kind, setKind] = useLocalStorage<'favorite' | 'rating'>({
        defaultValue: 'favorite',
        key: 'album-artist-favorite-songs-query-type',
    });
    const sort = useAppStore((state) => state.albumArtistDetailFavoriteSongsSort);
    const setSort = useAppStore((state) => state.actions.setAlbumArtistDetailFavoriteSongsSort);

    let shownKind = kind;
    if (canShowRatings && !showFavorites) shownKind = 'rating';
    else if (!canShowRatings && showFavorites) shownKind = 'favorite';

    const favorites = useQuery({
        ...artistsQueries.favoriteSongs({
            query: { artistId: routeId, type: 'favorite' },
            serverId,
        }),
        enabled: showFavorites,
    });
    const ratings = useQuery({
        ...artistsQueries.favoriteSongs({
            query: { artistId: routeId, type: 'rating' },
            serverId,
        }),
        enabled: canShowRatings,
    });
    const active = shownKind === 'rating' ? ratings : favorites;
    const songs = useMemo(() => active.data?.items ?? [], [active.data?.items]);
    const queue = useMemo(
        () =>
            sortSongList(
                searchLibraryItems(songs, debouncedSearch, LibraryItem.SONG),
                sort.sortBy,
                sort.sortOrder,
            ),
        [songs, debouncedSearch, sort.sortBy, sort.sortOrder],
    );

    const checking =
        (showFavorites && favorites.isLoading) || (canShowRatings && ratings.isLoading);
    const loading = active.isLoading || (!active.data && !active.isError);
    const any = !!favorites.data?.items?.length || !!ratings.data?.items?.length;
    if (!showFavorites && !canShowRatings) return null;
    if (!checking && !any) return null;

    const sortLabel =
        CLIENT_SIDE_SONG_FILTERS.find((filter) => filter.value === sort.sortBy)?.name || 'Sort';
    const ascending = sort.sortOrder === SortOrder.ASC;

    return (
        <section aria-label={t('page.albumArtistDetail.favoriteSongs')} className={styles.section}>
            <div className={styles.head}>
                <h2 className={tokens.sectionTitle}>{t('page.albumArtistDetail.favoriteSongs')}</h2>
                <div className={styles.headTools}>
                    <SectionPlay
                        disabled={loading || !songs.length}
                        onPlay={(type) => {
                            if (queue.length) player.addToQueueByData(queue, type);
                        }}
                    />
                    {songs.length > 0 && (
                        <Link
                            className={tokens.pill}
                            to={generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_FAVORITE_SONGS, {
                                albumArtistId: routeId,
                            })}
                        >
                            See all
                        </Link>
                    )}
                </div>
            </div>
            {(showFavorites && canShowRatings) || songs.length > 1 || !!search ? (
                <div className={styles.subRow}>
                    {showFavorites && canShowRatings && (
                        <Choice
                            label="Show"
                            onChange={setKind}
                            options={[
                                { label: t('common.favorite'), value: 'favorite' },
                                { label: t('common.rating'), value: 'rating' },
                            ]}
                            value={kind}
                        />
                    )}
                    {songs.length > 1 && (
                        <>
                            <ListSortByDropdownControlled
                                filters={CLIENT_SIDE_SONG_FILTERS}
                                itemType={LibraryItem.SONG}
                                setSortBy={(value) =>
                                    setSort(value as SongListSort, sort.sortOrder)
                                }
                                sortBy={sort.sortBy}
                                target={
                                    <button className={tokens.pill} title="Sort by" type="button">
                                        <Icon icon="sort" size="sm" />
                                        {sortLabel}
                                    </button>
                                }
                            />
                            <button
                                aria-label={ascending ? 'Ascending order' : 'Descending order'}
                                className={tokens.iconButton}
                                onClick={() =>
                                    setSort(sort.sortBy, ascending ? SortOrder.DESC : SortOrder.ASC)
                                }
                                title={ascending ? 'Ascending order' : 'Descending order'}
                                type="button"
                            >
                                <Icon icon={ascending ? 'sortAsc' : 'sortDesc'} size="md" />
                            </button>
                        </>
                    )}
                    {/* (kept while a search is typed, so a shorter list can still be cleared) */}
                    {(songs.length > SHORT || !!search) && (
                        <SearchPill
                            label="Search favorite songs"
                            onChange={setSearch}
                            value={search}
                        />
                    )}
                </div>
            ) : null}
            <SectionRows
                emptyNote={
                    debouncedSearch
                        ? 'No favorite songs match your search.'
                        : shownKind === 'rating'
                          ? "You haven't rated their songs yet."
                          : "You haven't hearted their songs yet."
                }
                loading={loading}
                queue={queue}
                searching={!!debouncedSearch}
            />
        </section>
    );
};
