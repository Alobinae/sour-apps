import { closeAllModals, openModal } from '@mantine/modals';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import styles from './video-wall.module.css';

import { api } from '/@/renderer/api';
import { openMusicVideo } from '/@/renderer/features/hermes-video/components/video-state';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { useAuthStore } from '/@/renderer/store';
import { addToQueueByData } from '/@/renderer/store/player.store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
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

export const openVideoWall = () => openModal({ children: <Watch />, size: '90vw', title: 'Watch' });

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
