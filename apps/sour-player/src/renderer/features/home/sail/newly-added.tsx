import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { generatePath, Link } from 'react-router';

import styles from './sail-home.module.css';
import tokens from './sail-tokens.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import {
    askedByFor,
    type HermesRequest,
    useHermesRequests,
} from '/@/renderer/features/home/sail/requests-match';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { timeAgo } from '/@/renderer/features/sour/api/sour-api';
import { isPodcast } from '/@/renderer/features/sour/podcasts/podcast-id';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import {
    type Album,
    AlbumListSort,
    LibraryItem,
    ServerType,
    type Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

// one big (the newest) and twelve in two rows
const MAX_TILES = 13;

interface AlbumTile {
    albumId: string;
    artist: string;
    askedBy?: string;
    at: number;
    count: number;
    imageId: null | string;
    imageUrl: null | string;
    // a cover from a song (songs list) or from the album (albums list)
    itemType: LibraryItem;
    key: string;
    kind: 'album';
    name: string;
    // counted from the new songs (not the whole album)
    newSongs: boolean;
}

type Blocked = { id: null | string; name: string }[];

interface SongTile {
    askedBy?: string;
    at: number;
    key: string;
    kind: 'song';
    song: Song;
}

type Tile = AlbumTile | SongTile;

const notBlocked = (blocked: Blocked) => {
    const names = new Set(blocked.map((b) => b.name.toLowerCase()));
    const ids = new Set(blocked.map((b) => b.id).filter(Boolean));
    return (song: Song) => {
        if (isPodcast(song)) return false;
        if (!blocked.length) return true;
        const artists = [...(song.artists || []), ...(song.albumArtists || [])];
        return !(
            names.has((song.artistName || '').toLowerCase()) ||
            artists.some((a) => (a.id && ids.has(a.id)) || names.has((a.name || '').toLowerCase()))
        );
    };
};

// newest first; songs from one album (an album that just came in) become one album tile
const tilesFromSongs = (songs: Song[], requests: HermesRequest[]): Tile[] => {
    const groups = new Map<string, Song[]>();
    for (const song of songs) {
        const key = song.albumId ? `a:${song.albumId}` : `s:${song.id}`;
        const list = groups.get(key);
        if (list) list.push(song);
        else groups.set(key, [song]);
    }
    const out: Tile[] = [];
    for (const [key, list] of groups) {
        const first = list[0];
        const at = Date.parse(first.createdAt) || 0;
        if (list.length >= 2 && first.albumId) {
            out.push({
                albumId: first.albumId,
                artist: first.albumArtistName || first.artistName,
                askedBy: list.map((s) => askedByFor(requests, s)).find(Boolean),
                at,
                count: list.length,
                imageId: first.imageId,
                imageUrl: first.imageUrl,
                itemType: LibraryItem.SONG,
                key,
                kind: 'album',
                name: first.album || first.name,
                newSongs: true,
            });
        } else {
            out.push({ askedBy: askedByFor(requests, first), at, key, kind: 'song', song: first });
        }
        if (out.length >= MAX_TILES) break;
    }
    return out;
};

const tilesFromAlbums = (albums: Album[], requests: HermesRequest[]): Tile[] =>
    albums.slice(0, MAX_TILES).map((album) => ({
        albumId: album.id,
        artist: album.albumArtistName,
        askedBy: askedByFor(requests, {
            album: album.name,
            albumArtistName: album.albumArtistName,
            artistName: album.albumArtistName,
            name: '',
        }),
        at: Date.parse(album.createdAt) || 0,
        count: album.songCount ?? 0,
        imageId: album.imageId,
        imageUrl: album.imageUrl,
        itemType: LibraryItem.ALBUM,
        key: `a:${album.id}`,
        kind: 'album',
        name: album.name,
        newSongs: false,
    }));

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const TileView = ({ hero, serverId, tile }: { hero: boolean; serverId: string; tile: Tile }) => {
    const player = usePlayer();
    const albumId = tile.kind === 'album' ? tile.albumId : tile.song.albumId;
    const to = albumId ? generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId }) : '#';
    const title = tile.kind === 'album' ? tile.name : tile.song.name;
    const sub =
        tile.kind === 'album'
            ? tile.count
                ? `Album · ${plural(tile.count, tile.newSongs ? 'new song' : 'song')}`
                : 'Album'
            : tile.song.artistName;
    // who asked for it; an album without a name to show says whose it is instead
    const meta = tile.askedBy
        ? `asked by ${tile.askedBy}`
        : tile.kind === 'album'
          ? tile.artist
          : undefined;
    const play = () => {
        if (tile.kind === 'album')
            player.addToQueueByFetch(serverId, [tile.albumId], LibraryItem.ALBUM, Play.NOW);
        else player.addToQueueByData([tile.song], Play.NOW, tile.song.id);
    };
    return (
        <div className={clsx(styles.tile, hero && styles.hero)}>
            <div className={styles.coverWrap}>
                <Link aria-label={`Open ${title}`} className={styles.cover} to={to}>
                    <ItemImage
                        className={styles.coverImage}
                        containerClassName={styles.coverImage}
                        id={tile.kind === 'album' ? tile.imageId : tile.song.imageId}
                        itemType={tile.kind === 'album' ? tile.itemType : LibraryItem.SONG}
                        serverId={serverId}
                        src={tile.kind === 'album' ? tile.imageUrl : tile.song.imageUrl}
                        type={hero ? 'header' : 'itemCard'}
                    />
                </Link>
                <button
                    aria-label={`Play ${title}`}
                    className={styles.play}
                    onClick={play}
                    title={`Play ${title}`}
                    type="button"
                >
                    <Icon icon="mediaPlay" size={hero ? 'xl' : 'lg'} />
                </button>
            </div>
            <div className={styles.text}>
                {hero && <span className={styles.eyebrow}>Added {timeAgo(tile.at)}</span>}
                <Link className={styles.title} title={title} to={to}>
                    {title}
                </Link>
                <span className={styles.sub}>
                    {sub}
                    {hero && tile.kind === 'album' && tile.artist ? ` · ${tile.artist}` : ''}
                </span>
                {meta && !(hero && !tile.askedBy) && <span className={styles.meta}>{meta}</span>}
            </div>
        </div>
    );
};

// (0.17) Home's first section: what came into the library last, the newest shown largest. Navidrome and Jellyfin
// sort songs by when they were added; a plain Subsonic server can't, so it shows the newest albums instead.
export const NewlyAdded = () => {
    const server = useCurrentServer();
    const serverId = server?.id || '';
    const blocked = useSourStore((state) => state.blocked);
    const requests = useHermesRequests();
    const songsByDate =
        server?.type === ServerType.NAVIDROME || server?.type === ServerType.JELLYFIN;

    const songs = useQuery({
        ...songsQueries.list({
            query: {
                limit: 80,
                sortBy: SongListSort.RECENTLY_ADDED,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: !!serverId && songsByDate,
        staleTime: 5 * 60000,
    });
    const noSongs = !songsByDate || songs.isError || (songs.isSuccess && !songs.data.items.length);
    const albums = useQuery({
        ...albumQueries.list({
            query: {
                limit: MAX_TILES,
                sortBy: AlbumListSort.RECENTLY_ADDED,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: !!serverId && noSongs,
        staleTime: 5 * 60000,
    });

    const keep = notBlocked(blocked);
    const tiles = !noSongs
        ? tilesFromSongs((songs.data?.items ?? []).filter(keep), requests)
        : tilesFromAlbums(albums.data?.items ?? [], requests);
    const loading = !noSongs ? songs.isLoading : albums.isLoading;

    // nothing to show (an empty library, or the server didn't answer): no section at all
    if (!serverId || (!loading && !tiles.length)) return null;

    return (
        <section aria-label="Newly added">
            <div className={tokens.sectionHead}>
                <h2 className={tokens.sectionTitle}>Newly added</h2>
                <Link
                    className={tokens.pill}
                    to={`${AppRoute.LIBRARY_ALBUMS}?sortBy=${AlbumListSort.RECENTLY_ADDED}&sortOrder=${SortOrder.DESC}`}
                >
                    See all
                </Link>
            </div>
            <div className={styles.fresh}>
                {loading
                    ? Array.from({ length: 9 }, (_, i) => (
                          <div
                              aria-hidden
                              className={clsx(styles.placeholder, i === 0 && styles.hero)}
                              key={i}
                          />
                      ))
                    : tiles.map((tile, i) => (
                          <TileView hero={i === 0} key={tile.key} serverId={serverId} tile={tile} />
                      ))}
            </div>
        </section>
    );
};
