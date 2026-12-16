import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import styles from './video.module.css';

import { openVideoPicker } from '/@/renderer/features/hermes-video/components/video-picker';
import { popOutVideo } from '/@/renderer/features/hermes-video/components/video-state';
import { thumb, VideoSurface } from '/@/renderer/features/hermes-video/components/video-sync';
import { type MusicVideo } from '/@/renderer/features/hermes-video/hooks/use-music-video';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { useVideoChoice, useVideoSources } from '/@/renderer/features/sour/versions/version-video';
import { ORIGINAL } from '/@/renderer/features/sour/versions/versions';
import { usePlayerSong } from '/@/renderer/store';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';
import { toast } from '/@/shared/components/toast/toast';

// ---------- the player ----------
interface SourVideoProps {
    artist: string;
    // (Stage) the song's name and friends, at the bottom left over the video
    caption?: ReactNode;
    // the line being sung, as subtitles
    subtitle?: ReactNode;
    title: string;
    // stage: as big as its box, with a "..." menu; floating: the small window
    variant: 'floating' | 'stage';
    video: MusicVideo;
}

export const SourVideo = ({
    artist,
    caption,
    subtitle,
    title,
    variant,
    video: saved,
}: SourVideoProps) => {
    // "Live": a live performance instead of the official video
    const [live, setLive] = useState<MusicVideo['live']>(null);
    const video: MusicVideo = live ? { ...saved, offset: 0, videoId: live.videoId } : saved;
    const url = useHermesUrl();
    const queryClient = useQueryClient();
    // (0.15) a version's own video: its timing and "wrong video" are the version's (Versions > Add a video)
    const versionVideo = !!saved.versionId;
    const [nudge, setNudge] = useState(0);
    const [saving, setSaving] = useState(false);
    const [timing, setTiming] = useState(false);
    const offset = (video.offset ?? 0) + nudge;
    const offsetRef = useRef(offset);
    useEffect(() => {
        offsetRef.current = offset;
    }, [offset]);

    const saveTiming = async () => {
        if (!url) return;
        setSaving(true);
        try {
            const res = await fetch(`${url}/api/videos/offset`, {
                body: JSON.stringify({ artist, offset, title }),
                headers: { 'content-type': 'application/json' },
                method: 'POST',
            });
            if (!res.ok) throw new Error(`Hermes Music returned ${res.status}`);
            queryClient.setQueryData(['hermes-video', url, artist, title], { ...saved, offset });
            setNudge(0);
            toast.success({ message: 'Video timing saved for everyone' });
        } catch (error) {
            toast.error({ message: (error as Error).message });
        } finally {
            setSaving(false);
        }
    };

    const toggleLive = async () => {
        if (live) return setLive(null);
        if (saved.live) return setLive(saved.live);
        try {
            const res = await fetch(`${url}/api/videos/live`, {
                body: JSON.stringify({ artist, title }),
                headers: { 'content-type': 'application/json' },
                method: 'POST',
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'No live performance found');
            setLive(json);
        } catch (error) {
            toast.error({ message: (error as Error).message });
        }
        return undefined;
    };

    const stage = variant === 'stage';
    const lining = saved.pending && !live;
    return (
        <div className={stage ? styles.stagePlayer : styles.floatingPlayer}>
            {/* the video's own picture, blurred, fills the space around it */}
            {stage && (
                <div
                    aria-hidden
                    className={styles.glow}
                    style={{ backgroundImage: `url("${thumb(video.videoId)}")` }}
                />
            )}
            <div className={styles.frame}>
                <VideoSurface
                    key={video.videoId}
                    offsetRef={offsetRef}
                    title={video.title || 'Video'}
                    videoId={video.videoId}
                />
                {/* clicks go to Sour Player, not to YouTube (its controls would fight the sync) */}
                <div className={styles.shield} />
                {!stage && lining && (
                    <div className={styles.note}>Lining the video up with the song...</div>
                )}
            </div>
            {stage && subtitle && <div className={styles.subtitle}>{subtitle}</div>}
            {stage && (
                <div className={styles.captionBar} data-stage-chrome="">
                    <div className={styles.caption}>{caption}</div>
                    <div className={styles.corner}>
                        {lining && (
                            <span className={styles.note}>
                                Lining the video up with the song...
                            </span>
                        )}
                        {timing && (
                            <div aria-label="Video timing" className={styles.timing} role="group">
                                <button
                                    aria-label="Video earlier"
                                    onClick={() => setNudge((n) => n - 0.25)}
                                    title="Video earlier"
                                    type="button"
                                >
                                    <Icon icon="minus" />
                                </button>
                                <span title="Where the song starts in the video">
                                    {offset >= 0 ? '+' : ''}
                                    {offset.toFixed(2)}s
                                </span>
                                <button
                                    aria-label="Video later"
                                    onClick={() => setNudge((n) => n + 0.25)}
                                    title="Video later"
                                    type="button"
                                >
                                    <Icon icon="plus" />
                                </button>
                                {!!nudge && !versionVideo && (
                                    <button
                                        className={styles.save}
                                        disabled={saving}
                                        onClick={saveTiming}
                                        type="button"
                                    >
                                        Save for everyone
                                    </button>
                                )}
                                <button
                                    aria-label="Done"
                                    onClick={() => setTiming(false)}
                                    title="Done"
                                    type="button"
                                >
                                    <Icon icon="check" />
                                </button>
                            </div>
                        )}
                        <VideoMenu
                            live={!!live}
                            now={saved.versionId ?? ORIGINAL}
                            onLive={toggleLive}
                            onTiming={() => setTiming((on) => !on)}
                            onWrong={() => openVideoPicker(artist, title)}
                            versionVideo={versionVideo}
                        />
                    </div>
                </div>
            )}
        </div>
    );
};

// ---------- the Stage video's "..." menu ----------
// Which video (the original's or a version's own), official or live, wrong video, timing and the small window.
// (Find video and Add link stay in Request music for now.)
const VideoMenu = ({
    live,
    now,
    onLive,
    onTiming,
    onWrong,
    versionVideo,
}: {
    live: boolean;
    now: string;
    onLive: () => void;
    onTiming: () => void;
    onWrong: () => void;
    versionVideo: boolean;
}) => {
    const song = usePlayerSong();
    const sources = useVideoSources(song);
    const uid = song?._uniqueId;
    return (
        <DropdownMenu position="top-end">
            <DropdownMenu.Target>
                <button
                    aria-label="Video options"
                    className={styles.more}
                    title="Video options"
                    type="button"
                >
                    <Icon icon="ellipsisHorizontal" size="lg" />
                </button>
            </DropdownMenu.Target>
            <DropdownMenu.Dropdown>
                {uid && sources.length > 1 && (
                    <>
                        <DropdownMenu.Label>Which video</DropdownMenu.Label>
                        {sources.map((s) => (
                            <DropdownMenu.Item
                                isSelected={s.id === now}
                                key={s.id}
                                leftSection={<Icon icon={s.id === now ? 'check' : 'musicVideo'} />}
                                onClick={() =>
                                    useVideoChoice.setState((st) => ({
                                        pick: { ...st.pick, [uid]: s.id },
                                    }))
                                }
                            >
                                {s.label}
                            </DropdownMenu.Item>
                        ))}
                        <DropdownMenu.Divider />
                    </>
                )}
                {!versionVideo && (
                    <DropdownMenu.Item leftSection={<Icon icon="radioTower" />} onClick={onLive}>
                        {live ? 'Back to the official video' : 'Live performance'}
                    </DropdownMenu.Item>
                )}
                {!versionVideo && (
                    <DropdownMenu.Item leftSection={<Icon icon="refresh" />} onClick={onWrong}>
                        Wrong video?
                    </DropdownMenu.Item>
                )}
                <DropdownMenu.Item leftSection={<Icon icon="duration" />} onClick={onTiming}>
                    Timing
                </DropdownMenu.Item>
                <DropdownMenu.Item leftSection={<Icon icon="appWindow" />} onClick={popOutVideo}>
                    Pop out
                </DropdownMenu.Item>
            </DropdownMenu.Dropdown>
        </DropdownMenu>
    );
};
