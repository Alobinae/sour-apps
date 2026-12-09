import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { type CSSProperties, type TouchEvent, useEffect, useRef, useState } from 'react';

import styles from './sour-stage.module.css';

import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import { SourVideo } from '/@/renderer/features/hermes-video/components/video-player';
import { type MusicVideo } from '/@/renderer/features/hermes-video/hooks/use-music-video';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { socialApi } from '/@/renderer/features/sour/api/social-api';
import { PeelOff } from '/@/renderer/features/sour/stage/peel-off';
import { StageInfo, StageViz } from '/@/renderer/features/sour/stage/stage-dock';
import { setStageMode } from '/@/renderer/features/sour/stage/stage-look';
import {
    KaraokeLine,
    type StageLyrics,
    useCurrentLine,
} from '/@/renderer/features/sour/stage/stage-lyrics';
import { toggleStage } from '/@/renderer/features/sour/stage/stage-store';
import { useSourProfiles, useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { getReason } from '/@/renderer/features/sour/utils/reasons';
import { VersionPill } from '/@/renderer/features/sour/versions/version-picker';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerStatus } from '/@/renderer/store/player.store';
import { Icon } from '/@/shared/components/icon/icon';
import { type QueueSong } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

// The Stage's three modes: Lyrics, Video and Cover.

// calm: reduced motion or simple mode (fades only, nothing moves)
export const useCalm = () => useSourStore((s) => !!s.look.reducedMotion || !!s.look.simple);

// why the song is playing ("From Jay's radio", "Added by Mia in Friday night")
const useWhy = (song?: QueueSong) => {
    const group = useGroupPlayStore((s) => s.state);
    const groupSong = group && !group.ended ? group.queue[group.index] : undefined;
    const addedBy = groupSong && groupSong.id === song?.id ? groupSong.by : null;
    const why = getReason(song?.id) ?? (addedBy ? `Added by ${addedBy} in ${group?.name}` : null);
    return { addedBy, why };
};

// phones: swipe the cover left/right to skip, down to close, up for the queue
const useSwipe = (phone: boolean) => {
    const controls = usePlayer();
    const touch = useRef<null | { x: number; y: number }>(null);
    if (!phone) return {};
    return {
        onTouchEnd: (e: TouchEvent) => {
            if (!touch.current) return;
            const t = e.changedTouches[0];
            const dx = t.clientX - touch.current.x;
            const dy = t.clientY - touch.current.y;
            touch.current = null;
            if (Math.max(Math.abs(dx), Math.abs(dy)) < 50) return;
            if (Math.abs(dx) > Math.abs(dy)) {
                if (dx < 0) controls.mediaNext(false);
                else controls.mediaPrevious(false);
            } else if (dy > 0) toggleStage(false);
            else {
                toggleStage(false);
                window.location.hash = AppRoute.NOW_PLAYING;
            }
        },
        onTouchStart: (e: TouchEvent) => {
            touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        },
    };
};

// the song's name big, the artist and album under it, its version and why it's playing
const StageTitles = ({ className, song }: { className?: string; song?: QueueSong }) => {
    const { why } = useWhy(song);
    return (
        <div className={clsx(styles.titles, className)}>
            <VersionPill className={styles.pill} />
            <div className={styles.title}>{song?.name ?? 'Nothing playing'}</div>
            {song?.artistName && <div className={styles.artist}>{song.artistName}</div>}
            {song?.album && <div className={styles.album}>{song.album}</div>}
            {why && <div className={styles.why}>{why}</div>}
        </div>
    );
};

// ---------- Lyrics ----------
const LyricLines = ({ lyrics }: { lyrics: StageLyrics }) => {
    const { lines, noLyrics, offset, synced, translated } = lyrics;
    const style = useSourStore((s) => s.look.lyricStyle);
    const scale = useSourStore((s) => s.look.lyricScale ?? 1);
    const calm = useCalm();
    const current = useCurrentLine(lines, synced, offset);
    const box = useRef<HTMLDivElement>(null);
    const controls = usePlayer();
    // scrolling the lyrics by hand: they stay where you put them for a few seconds
    const handled = useRef(0);
    useEffect(() => {
        const el = box.current;
        if (!el) return undefined;
        const hold = () => {
            handled.current = performance.now();
        };
        el.addEventListener('wheel', hold, { passive: true });
        el.addEventListener('touchmove', hold, { passive: true });
        return () => {
            el.removeEventListener('wheel', hold);
            el.removeEventListener('touchmove', hold);
        };
    }, []);
    // the line being sung sits a little above the middle
    useEffect(() => {
        const el = box.current;
        if (!el || performance.now() - handled.current < 4000) return;
        const line = el.querySelector<HTMLElement>(`[data-line="${current}"]`);
        el.scrollTo({
            behavior: calm ? 'auto' : 'smooth',
            top: line ? line.offsetTop - el.clientHeight * 0.4 + line.clientHeight / 2 : 0,
        });
    }, [calm, current, lines]);

    if (!lines.length) {
        return (
            <div className={styles.lyricsArea}>
                <div className={styles.empty}>{noLyrics ? 'No lyrics for this song' : ''}</div>
            </div>
        );
    }
    const seek = (startMs: number) =>
        controls.mediaSeekToTimestamp(Math.max(0, (startMs - offset) / 1000));
    return (
        <div
            // "One big line" needs timed lyrics: without them the lines are centred instead
            className={clsx(
                styles.lyricsArea,
                style === 'huge' && !synced ? styles.centered : styles[style],
            )}
            ref={box}
            style={{ '--lyric-scale': scale } as CSSProperties}
        >
            {translated.isError && (
                <div className={styles.translation}>{translated.error.message}</div>
            )}
            {style === 'huge' && synced ? (
                <div className={styles.hugeLine}>
                    <div className={clsx(styles.line, styles.current)} key={current}>
                        <KaraokeLine
                            line={lines[Math.max(0, current)] ?? { startMs: 0, text: '' }}
                            next={lines[current + 1]}
                            offsetMs={offset}
                        />
                    </div>
                </div>
            ) : (
                lines.map((line, i) => (
                    <div
                        className={clsx(styles.line, {
                            [styles.current]: i === current,
                            [styles.past]: synced && i < current,
                        })}
                        data-line={i}
                        data-seek={synced ? '' : undefined}
                        key={`${i}-${line.startMs}`}
                        onClick={synced ? () => seek(line.startMs) : undefined}
                        title={synced && i !== current ? 'Play from here' : undefined}
                    >
                        {synced && i === current ? (
                            <KaraokeLine line={line} next={lines[i + 1]} offsetMs={offset} />
                        ) : (
                            line.text || '♪'
                        )}
                        {translated.data?.[i] && line.text && (
                            <div className={styles.translation}>{translated.data[i]}</div>
                        )}
                    </div>
                ))
            )}
        </div>
    );
};

// a small cover and the song on the side, the words big
export const LyricsMode = ({
    cover,
    lyrics,
    phone,
    song,
}: {
    cover?: null | string;
    lyrics: StageLyrics;
    phone: boolean;
    song?: QueueSong;
}) => {
    const swipe = useSwipe(phone);
    return (
        <div className={styles.lyricsMode}>
            <aside className={styles.spine} {...swipe}>
                <button
                    aria-label="Show the cover big"
                    className={styles.cardMini}
                    data-beat=""
                    onClick={() => setStageMode('cover')}
                    type="button"
                >
                    {cover ? <img alt="" src={cover} /> : <Icon icon="itemSong" size="xl" />}
                </button>
                <StageTitles song={song} />
            </aside>
            <LyricLines lyrics={lyrics} />
        </div>
    );
};

// ---------- Cover ----------
// the cover card: tilts towards the mouse, flips over for the song's details, peels off when the song changes
const FlipCard = ({ cover, song }: { cover?: null | string; song?: QueueSong }) => {
    const hermes = useHermesUrl();
    const vinyl = useSourStore((s) => s.look.stageVinyl);
    const calm = useCalm();
    const playing = usePlayerStatus() === PlayerStatus.PLAYING;
    const { addedBy } = useWhy(song);
    const [flipped, setFlipped] = useState(false);
    const [tilt, setTilt] = useState({ x: 0, y: 0 });
    const profiles = useSourProfiles().data ?? [];
    const sourness = useQuery({
        enabled: !!hermes && !!song?.id,
        queryFn: () => socialApi.sourness(hermes, song?.id || ''),
        queryKey: ['sour-sourness', hermes, song?.id],
        retry: false,
    }).data;
    const notes = useQuery({
        enabled: !!hermes && !!song?.id,
        queryFn: () => socialApi.notes(hermes, song?.id || ''),
        queryKey: ['sour-song-notes', hermes, song?.id],
        retry: false,
    }).data;
    const fans = profiles
        .map((p) => ({ p, plays: p.stats?.topSongs.find((t) => t.id === song?.id)?.plays ?? 0 }))
        .filter((x) => x.plays > 0)
        .sort((a, b) => b.plays - a.plays)
        .slice(0, 5);

    useEffect(() => {
        setFlipped(false);
    }, [song?._uniqueId]);

    // a new song: the old cover peels off the new one (not when it's the same cover)
    const [peel, setPeel] = useState<null | { id: string; src: string }>(null);
    const shown = useRef<{ id?: string; src?: null | string }>({});
    useEffect(() => {
        const before = shown.current;
        shown.current = { id: song?._uniqueId, src: cover };
        if (!song || !before.id || before.id === song._uniqueId) return;
        if (before.src && before.src !== cover && !vinyl && !calm) {
            setPeel({ id: song._uniqueId, src: before.src });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [song?._uniqueId, cover]);

    const still = vinyl || flipped || calm;
    return (
        <div
            className={styles.cardWrap}
            data-beat=""
            onMouseLeave={() => setTilt({ x: 0, y: 0 })}
            onMouseMove={(e) => {
                if (still) return;
                const r = e.currentTarget.getBoundingClientRect();
                setTilt({
                    x: ((e.clientX - r.left) / r.width - 0.5) * 10,
                    y: ((e.clientY - r.top) / r.height - 0.5) * -10,
                });
            }}
        >
            <button
                aria-label={flipped ? 'Show the cover' : 'Show the song details'}
                className={clsx(styles.card, { [styles.flipped]: flipped })}
                onClick={() => setFlipped((f) => !f)}
                style={
                    still ? undefined : { transform: `rotateY(${tilt.x}deg) rotateX(${tilt.y}deg)` }
                }
                type="button"
            >
                <div
                    className={clsx(styles.front, {
                        [styles.spinning]: vinyl && playing && !calm,
                        [styles.vinyl]: vinyl,
                    })}
                >
                    {cover ? <img alt="" src={cover} /> : <Icon icon="itemSong" size="xl" />}
                    {vinyl && <span className={styles.hole} />}
                </div>
                {peel && peel.id === song?._uniqueId && !flipped && (
                    <PeelOff key={peel.id} onDone={() => setPeel(null)} src={peel.src} />
                )}
                <div className={styles.back}>
                    <div className={styles.backTitle}>{song?.name}</div>
                    <div>{song?.artistName}</div>
                    <div className={styles.muted}>{song?.album}</div>
                    <dl className={styles.facts}>
                        {!!song?.releaseYear && (
                            <>
                                <dt>Year</dt>
                                <dd>{song.releaseYear}</dd>
                            </>
                        )}
                        {!!song?.trackNumber && (
                            <>
                                <dt>Track</dt>
                                <dd>
                                    {song.trackNumber}
                                    {song.discNumber > 1 ? ` (disc ${song.discNumber})` : ''}
                                </dd>
                            </>
                        )}
                        {!!song?.genres?.length && (
                            <>
                                <dt>Genre</dt>
                                <dd>{song.genres.map((g) => g.name).join(', ')}</dd>
                            </>
                        )}
                        {!!song?.bpm && (
                            <>
                                <dt>Tempo</dt>
                                <dd>{song.bpm} bpm</dd>
                            </>
                        )}
                        <dt>Your plays</dt>
                        <dd>{song?.playCount ? song.playCount : 'New to you'}</dd>
                        {sourness && sourness.score !== null && (
                            <>
                                <dt>Sourness</dt>
                                <dd title="How often the group skips it on the radio">
                                    {sourness.score}%{' '}
                                    {sourness.score < 15
                                        ? '(loved)'
                                        : sourness.score > 50
                                          ? '(often skipped)'
                                          : ''}
                                </dd>
                            </>
                        )}
                        {addedBy && (
                            <>
                                <dt>Added by</dt>
                                <dd>{addedBy}</dd>
                            </>
                        )}
                    </dl>
                    {fans.length > 0 && (
                        <div className={styles.fans}>
                            Friends who play it a lot:{' '}
                            {fans.map((f) => `${f.p.name} (${f.plays})`).join(', ')}
                        </div>
                    )}
                    {!!notes?.length && (
                        <div className={styles.fans}>
                            {notes.slice(0, 3).map((n) => (
                                <div key={n.id}>
                                    📌 <b>{n.fromName}:</b> {n.text}
                                </div>
                            ))}
                        </div>
                    )}
                    <div className={styles.muted}>Click to flip back</div>
                </div>
            </button>
        </div>
    );
};

// the cover card big over the visualizer
export const CoverMode = ({
    color,
    cover,
    phone,
    song,
}: {
    color: string;
    cover?: null | string;
    phone: boolean;
    song?: QueueSong;
}) => {
    const swipe = useSwipe(phone);
    return (
        <div className={styles.coverMode}>
            <StageViz className={styles.coverViz} color={color} cover={cover} />
            <div className={styles.coverStack} {...swipe}>
                <FlipCard cover={cover} song={song} />
                <StageTitles className={styles.titlesBig} song={song} />
            </div>
        </div>
    );
};

// ---------- Video ----------
// the line being sung, over the video (words fill in as they're sung)
const VideoSubtitle = ({ lyrics }: { lyrics: StageLyrics }) => {
    const { lines, offset, synced } = lyrics;
    const karaoke = useSourStore((s) => s.look.lyricStyle === 'karaoke');
    const current = useCurrentLine(lines, synced, offset);
    const line = current >= 0 ? lines[current] : undefined;
    if (!line?.text) return null;
    return (
        <div className={clsx(styles.subtitleLine, { [styles.karaoke]: karaoke })}>
            <span className={styles.current}>
                <KaraokeLine line={line} next={lines[current + 1]} offsetMs={offset} />
            </span>
        </div>
    );
};

// the music video as big as the Stage, the song at the bottom left
export const VideoMode = ({
    cover,
    lyrics,
    song,
    video,
}: {
    cover?: null | string;
    lyrics: StageLyrics;
    song?: QueueSong;
    video?: MusicVideo | null;
}) => {
    if (!song) return null;
    if (!video) {
        // the song just changed: its video is on its way
        return (
            <div className={styles.videoWait}>
                {cover && <img alt="" src={cover} />}
                <span>Getting the video...</span>
            </div>
        );
    }
    return (
        <SourVideo
            artist={song.artistName}
            caption={
                <div className={styles.videoCaption}>
                    <StageTitles song={song} />
                    <StageInfo className={styles.videoInfo} />
                </div>
            }
            key={video.videoId}
            subtitle={<VideoSubtitle lyrics={lyrics} />}
            title={song.name}
            variant="stage"
            video={video}
        />
    );
};
