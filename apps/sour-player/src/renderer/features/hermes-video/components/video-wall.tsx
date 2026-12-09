import { closeAllModals, openModal } from '@mantine/modals';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { useState } from 'react';

import styles from './video-wall.module.css';

import { api } from '/@/renderer/api';
import { SailEmpty, SailGhosts } from '/@/renderer/features/hermes-video/components/video-sail';
import { openMusicVideo } from '/@/renderer/features/hermes-video/components/video-state';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { useAuthStore } from '/@/renderer/store';
import { addToQueueByData } from '/@/renderer/store/player.store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { type Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

// ---------- playing a song for its video ----------
export interface VideoEntry {
    artist: string;
    at?: string;
    live?: unknown;
    song: string;
    title: string;
    videoId: string;
}

// every song with a video, from Hermes Music
export const useVideoList = () => {
    const url = useHermesUrl();
    return useQuery({
        enabled: !!url,
        queryFn: async () => {
            const res = await fetch(`${url}/api/videos`);
            const json = await res.json().catch(() => null);
            if (!Array.isArray(json))
                throw new Error("That address doesn't answer like Hermes Music");
            return json as VideoEntry[];
        },
        queryKey: ['video-wall', url],
        // one more try, then the wall says it couldn't load (the app's default retries forever in builds)
        retry: 1,
        staleTime: 5 * 60 * 1000,
    });
};

const songKey = (artist: string, title: string) =>
    `${artist}|${title}`.toLowerCase().replace(/[^a-z0-9|]+/g, '');

// keeps only the songs that have a video (for "Play as videos")
export const withVideos = (songs: Song[], list: VideoEntry[]) => {
    const keys = new Set(list.map((v) => songKey(v.artist, v.song)));
    return songs.filter(
        (s) =>
            keys.has(songKey(s.artistName, s.name)) ||
            keys.has(songKey(s.albumArtists?.[0]?.name || '', s.name)),
    );
};

// plays songs and shows them in the Stage's Video mode
export const playAsVideos = async (songs: Song[]) => {
    if (!songs.length) return toast.info({ message: 'None of these songs have a video yet' });
    await addToQueueByData(Play.NOW, songs);
    openMusicVideo();
    return undefined;
};

// finds the library song for a video and plays it with its video
export const playVideoEntry = async (v: VideoEntry) => {
    const serverId = useAuthStore.getState().currentServer?.id;
    if (!serverId) return toast.error({ message: 'Pick a music server first' });
    const res = await api.controller
        .search({
            apiClientProps: { serverId },
            query: {
                albumArtistLimit: 0,
                albumLimit: 0,
                query: `${v.song} ${v.artist}`,
                songLimit: 10,
            },
        })
        .catch(() => null);
    const want = songKey(v.artist, v.song);
    const songs = res?.songs ?? [];
    const hit =
        songs.find((s) => songKey(s.artistName, s.name) === want) ??
        songs.find((s) => s.name.toLowerCase() === v.song.toLowerCase());
    if (!hit) return toast.error({ message: `${v.song} isn't on your music server` });
    closeAllModals();
    return playAsVideos([hit]);
};

const VideoCard = ({ v }: { v: VideoEntry }) => (
    <button className={styles.wallItem} onClick={() => playVideoEntry(v)} type="button">
        <img alt="" loading="lazy" src={`https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`} />
        <Text fw={600} size="sm" truncate>
            {v.song}
        </Text>
        <Text isMuted size="xs" truncate>
            {v.artist}
        </Text>
    </button>
);

// ---------- Watch: every song that has a video ----------
const Watch = () => {
    const list = useVideoList();
    const [q, setQ] = useState('');
    const all = list.data ?? [];
    if (list.isFetched && !all.length)
        return (
            <Text isMuted>No videos yet - an admin can find them in Sour Library &gt; Videos.</Text>
        );
    const newest = [...all]
        .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
        .slice(0, 12);
    const live = all.filter((v) => v.live);
    const shown = q.trim()
        ? all.filter((v) => `${v.artist} ${v.song}`.toLowerCase().includes(q.trim().toLowerCase()))
        : all;
    return (
        <Stack gap="lg">
            <TextInput
                onChange={(e) => setQ(e.currentTarget.value)}
                placeholder={`Search ${all.length} videos`}
                value={q}
            />
            {!q.trim() && (
                <>
                    <Stack gap="xs">
                        <Text className={styles.rowTitle}>New videos</Text>
                        <div className={styles.row}>
                            {newest.map((v) => (
                                <VideoCard key={v.videoId} v={v} />
                            ))}
                        </div>
                    </Stack>
                    {!!live.length && (
                        <Stack gap="xs">
                            <Text className={styles.rowTitle}>With a live version</Text>
                            <div className={styles.row}>
                                {live.slice(0, 12).map((v) => (
                                    <VideoCard key={v.videoId} v={v} />
                                ))}
                            </div>
                        </Stack>
                    )}
                </>
            )}
            <Stack gap="xs">
                <Text className={styles.rowTitle}>{q.trim() ? 'Results' : 'All videos'}</Text>
                <div className={styles.wall}>
                    {shown.map((v) => (
                        <VideoCard key={v.videoId} v={v} />
                    ))}
                </div>
            </Stack>
        </Stack>
    );
};

// ---------- (0.17) Watch in the Sail look: pill filters and search over a grid of cover cards ----------

// a video as a Sail cover card: the 16:9 picture, the song and artist under it, a round play button on hover
const SailVideoCard = ({ v }: { v: VideoEntry }) => (
    <button
        className={styles.sailTile}
        onClick={() => playVideoEntry(v)}
        title={`Play ${v.song} - ${v.artist}`}
        type="button"
    >
        <span className={styles.sailThumb}>
            <img alt="" loading="lazy" src={`https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`} />
            <span aria-hidden className={styles.sailPlay}>
                <Icon icon="mediaPlay" size="lg" />
            </span>
        </span>
        <span className={styles.sailTitle}>{v.song}</span>
        <span className={styles.sailSub}>{v.artist}</span>
    </button>
);

type WallFilter = 'all' | 'live' | 'new';

const SailWatch = () => {
    const url = useHermesUrl();
    const list = useVideoList();
    const [q, setQ] = useState('');
    const [filter, setFilter] = useState<WallFilter>('all');
    const all = list.data ?? [];
    const newest = [...all]
        .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
        .slice(0, 12);
    const live = all.filter((v) => v.live);
    // (a list without live versions any more falls back to all of them)
    const on = filter === 'live' && !live.length ? 'all' : filter;
    const needle = q.trim().toLowerCase();
    // a search looks through every video, whichever pill is on
    const base = needle ? all : on === 'new' ? newest : on === 'live' ? live : all;
    const shown = needle
        ? base.filter((v) => `${v.artist} ${v.song}`.toLowerCase().includes(needle))
        : base;

    if (!url)
        return (
            <SailEmpty title="Hermes Music isn't connected">
                Music videos come from Hermes Music. Add its address in Settings &gt; General &gt;
                Music videos first.
            </SailEmpty>
        );
    if (list.error && !all.length)
        return (
            <SailEmpty icon="warn" title="Couldn't load the videos">
                {(list.error as Error).message}
                <button className={styles.sailPill} onClick={() => list.refetch()} type="button">
                    Try again
                </button>
            </SailEmpty>
        );
    if (list.isFetched && !all.length)
        return (
            <SailEmpty title="No videos yet">
                An admin can find them in Sour Library &gt; Videos.
            </SailEmpty>
        );

    const pill = (id: WallFilter, label: string) => (
        <button
            aria-pressed={on === id}
            className={clsx(styles.sailSegment, on === id && styles.sailSegmentOn)}
            onClick={() => setFilter(id)}
            type="button"
        >
            {label}
        </button>
    );
    return (
        <div className={styles.sailWatch}>
            <div className={styles.sailBar}>
                <label className={styles.sailSearch}>
                    <Icon icon="search" size={16} />
                    <input
                        aria-label="Search the videos"
                        onChange={(e) => setQ(e.currentTarget.value)}
                        placeholder={all.length ? `Search ${all.length} videos` : 'Search'}
                        value={q}
                    />
                    {q && (
                        <button
                            aria-label="Clear the search"
                            className={styles.sailClear}
                            onClick={() => setQ('')}
                            type="button"
                        >
                            <Icon icon="x" size={14} />
                        </button>
                    )}
                </label>
                <div aria-label="Show" className={styles.sailSegmented} role="group">
                    {pill('all', 'All videos')}
                    {pill('new', 'New')}
                    {!!live.length && pill('live', 'With a live version')}
                </div>
            </div>
            {list.isLoading ? (
                <SailGhosts count={8} />
            ) : shown.length ? (
                <div className={styles.sailGrid}>
                    {shown.map((v) => (
                        <SailVideoCard key={v.videoId} v={v} />
                    ))}
                </div>
            ) : (
                <SailEmpty icon="search" title="Nothing matches">
                    No video here for &quot;{q.trim()}&quot;.
                </SailEmpty>
            )}
        </div>
    );
};

const WatchWall = () => (useIsSail() ? <SailWatch /> : <Watch />);

export const openVideoWall = () =>
    openModal({ children: <WatchWall />, size: '90vw', title: 'Watch' });

// Home: the newest videos
export const VideoShelf = () => {
    const list = useVideoList();
    const newest = [...(list.data ?? [])]
        .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
        .slice(0, 10);
    if (!newest.length) return null;
    return (
        <Stack gap="xs">
            <Group justify="space-between">
                <Text className={styles.rowTitle}>New videos</Text>
                <Button onClick={openVideoWall} size="compact-xs" variant="subtle">
                    Watch all
                </Button>
            </Group>
            <div className={styles.row}>
                {newest.map((v) => (
                    <VideoCard key={v.videoId} v={v} />
                ))}
            </div>
        </Stack>
    );
};
