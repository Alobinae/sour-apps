import { closeAllModals, openModal } from '@mantine/modals';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useId, useState } from 'react';

import styles from './video-wall.module.css';

import { SailEmpty, SailGhosts } from '/@/renderer/features/hermes-video/components/video-sail';
import { thumb } from '/@/renderer/features/hermes-video/components/video-sync';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

// ---------- the video picker: the other videos that could be this song ("Wrong video?") ----------
const VideoPicker = ({ artist, title }: { artist: string; title: string }) => {
    const url = useHermesUrl();
    const queryClient = useQueryClient();
    const [link, setLink] = useState('');
    const sail = useIsSail();
    const linkId = useId();
    const list = useQuery({
        enabled: !!url,
        queryFn: async () => {
            const q = new URLSearchParams({ artist, title });
            const res = await fetch(`${url}/api/videos/candidates?${q}`);
            const json = await res.json().catch(() => null);
            if (!res.ok) throw new Error(json?.error || `Hermes Music returned ${res.status}`);
            return json as {
                candidates: { channel: string; id: string; title: string }[];
                current: null | string;
            };
        },
        queryKey: ['video-candidates', url, artist, title],
        retry: false,
    });
    const pick = async (videoId: string, videoTitle?: string, channel?: string) => {
        try {
            const res = await fetch(`${url}/api/videos/pick`, {
                body: JSON.stringify({ artist, channel, title, videoId, videoTitle }),
                headers: { 'content-type': 'application/json' },
                method: 'POST',
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || `Hermes Music returned ${res.status}`);
            closeAllModals();
            toast.success({
                message: 'Video changed for everyone - lining it up with the song now',
            });
            await queryClient.invalidateQueries({ queryKey: ['hermes-video', url] });
        } catch (error) {
            toast.error({ message: (error as Error).message });
        }
    };
    // (0.17) Sail: the candidates as cover cards (the one playing now ringed), a pill box for a link
    if (sail) {
        const candidates = list.data?.candidates ?? [];
        return (
            <div className={styles.sailPicker}>
                {list.isLoading && (
                    <>
                        <span className={styles.sailNote}>Looking for videos of this song...</span>
                        <SailGhosts count={6} picker />
                    </>
                )}
                {list.error && (
                    <SailEmpty icon="warn" title="Couldn't look for videos">
                        {(list.error as Error).message}
                    </SailEmpty>
                )}
                {!!candidates.length && (
                    <div className={styles.sailPickGrid}>
                        {candidates.map((c) => {
                            const now = c.id === list.data?.current;
                            return (
                                <button
                                    aria-pressed={now}
                                    className={clsx(styles.sailTile, now && styles.sailTileOn)}
                                    key={c.id}
                                    onClick={() => pick(c.id, c.title, c.channel)}
                                    title={c.title}
                                    type="button"
                                >
                                    <span className={styles.sailThumb}>
                                        <img alt="" src={thumb(c.id)} />
                                    </span>
                                    <span className={styles.sailTitleTwoLines}>{c.title}</span>
                                    <span className={styles.sailSub}>
                                        {now && (
                                            <span className={styles.sailNow}>Playing now - </span>
                                        )}
                                        {c.channel}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}
                {list.isSuccess && !candidates.length && (
                    <SailEmpty icon="search" title="No other videos found">
                        Paste a YouTube link below instead.
                    </SailEmpty>
                )}
                <div className={styles.sailLink}>
                    <label className={styles.sailLabel} htmlFor={linkId}>
                        Or paste a YouTube link
                    </label>
                    <div className={styles.sailLinkRow}>
                        <input
                            className={styles.sailInput}
                            id={linkId}
                            onChange={(e) => setLink(e.currentTarget.value)}
                            placeholder="https://youtu.be/..."
                            value={link}
                        />
                        <button
                            className={styles.sailPrimary}
                            disabled={link.trim().length < 11}
                            onClick={() => pick(link.trim())}
                            type="button"
                        >
                            Use it
                        </button>
                    </div>
                </div>
            </div>
        );
    }
    return (
        <Stack gap="md">
            {list.isLoading && <Text isMuted>Looking for videos of this song...</Text>}
            {list.error && <Text isMuted>{(list.error as Error).message}</Text>}
            <div className={styles.pickGrid}>
                {(list.data?.candidates ?? []).map((c) => (
                    <button
                        className={c.id === list.data?.current ? styles.pickOn : styles.pick}
                        key={c.id}
                        onClick={() => pick(c.id, c.title, c.channel)}
                        type="button"
                    >
                        <img alt="" src={thumb(c.id)} />
                        <Text fw={600} lineClamp={2} size="sm">
                            {c.title}
                        </Text>
                        <Text isMuted size="xs" truncate>
                            {c.id === list.data?.current ? 'Playing now - ' : ''}
                            {c.channel}
                        </Text>
                    </button>
                ))}
            </div>
            <Group align="flex-end" gap="xs" wrap="nowrap">
                <TextInput
                    label="Or paste a YouTube link"
                    onChange={(e) => setLink(e.currentTarget.value)}
                    placeholder="https://youtu.be/..."
                    style={{ flex: 1 }}
                    value={link}
                />
                <Button disabled={link.trim().length < 11} onClick={() => pick(link.trim())}>
                    Use it
                </Button>
            </Group>
        </Stack>
    );
};

export const openVideoPicker = (artist: string, title: string) =>
    openModal({
        children: <VideoPicker artist={artist} title={title} />,
        size: 'xl',
        title: `Which video is ${title}?`,
    });
