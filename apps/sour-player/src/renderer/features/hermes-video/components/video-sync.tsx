import { useQuery } from '@tanstack/react-query';
import { type RefObject, useEffect, useRef, useState } from 'react';

import styles from './video.module.css';

import { type MusicVideo } from '/@/renderer/features/hermes-video/hooks/use-music-video';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { desktopInfo } from '/@/renderer/platform/desktop-info';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { PlayerStatus } from '/@/shared/types/types';

// The music video's picture, kept in step with the song (which keeps playing from the music server): Hermes
// Music's own copy of the video when it has one, YouTube's player until then.

// YouTube player states
const YT_PLAYING = 1;
const YT_BUFFERING = 3;
// the speeds YouTube's player plays at (it reports its own list once it loads)
const YT_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

interface YouTubeMessage {
    event?: string;
    info?: {
        availablePlaybackRates?: number[];
        currentTime?: number;
        duration?: number;
        playbackRate?: number;
        playerState?: number;
    };
}

// ---------- the sync engine ----------
// Keeps a muted YouTube video in step with the song, which keeps playing from the music server: it follows
// play, pause, seek and the song's speed. YouTube only plays at quarter steps (0.75, 1, 1.25...), so a
// speed in between (Slowed is 0.85) switches between the two nearest steps to land on it on average,
// instead of drifting and jumping back. Subtitles are switched off whenever the video (re)starts, since
// YouTube turns them on for muted videos.
const useVideoSync = (
    frame: RefObject<HTMLIFrameElement | null>,
    offsetRef: { current: number },
) => {
    useEffect(() => {
        const yt = {
            at: 0,
            duration: 0,
            heard: -1e9,
            rate: 1,
            rates: YT_RATES,
            state: -1,
            time: 0,
        };
        const send = (message: Record<string, unknown>) =>
            frame.current?.contentWindow?.postMessage(JSON.stringify(message), '*');
        const command = (func: string, args: unknown[] = []) =>
            send({ args, event: 'command', func });
        const noCaptions = () => {
            command('setOption', ['captions', 'track', {}]);
            command('unloadModule', ['captions']);
            command('unloadModule', ['cc']);
        };
        let captionsUntil = performance.now() + 20000;

        const onMessage = (event: MessageEvent) => {
            if (event.source !== frame.current?.contentWindow) return;
            let data: YouTubeMessage;
            try {
                data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
            } catch {
                return;
            }
            if (data.event !== 'infoDelivery' && data.event !== 'onReady') return;
            const info = data.info ?? {};
            yt.heard = performance.now();
            if (typeof info.currentTime === 'number') {
                yt.time = info.currentTime;
                yt.at = performance.now();
            }
            if (typeof info.duration === 'number') yt.duration = info.duration;
            if (typeof info.playbackRate === 'number') yt.rate = info.playbackRate;
            if (Array.isArray(info.availablePlaybackRates) && info.availablePlaybackRates.length)
                yt.rates = [...info.availablePlaybackRates].sort((a, b) => a - b);
            if (typeof info.playerState === 'number') {
                if (info.playerState === YT_PLAYING && yt.state !== YT_PLAYING) {
                    noCaptions();
                    captionsUntil = performance.now() + 6000;
                }
                yt.state = info.playerState;
            }
        };
        window.addEventListener('message', onMessage);

        let clock = -1;
        let clockAt = 0;
        let lastRaw = -1;
        let settleUntil = 0;
        let measure = false;
        let lead = 0.3;
        let offBeats = 0;
        let lastCommand = 0;
        let lastCaptions = 0;
        let wantRate = 1;
        const tick = () => {
            const now = performance.now();
            // ask the player to report its time until it does (also after it reloads)
            if (now - yt.heard > 2000 && now - lastCommand > 1000) {
                send({ channel: 'widget', event: 'listening', id: 'sour-video' });
                command('mute');
                noCaptions();
                lastCommand = now;
                wantRate = 0; // a (re)loaded player starts at normal speed: send the speed again
                captionsUntil = now + 20000;
            }
            // subtitles again for the first seconds after a start (YouTube can switch them on late)
            if (now < captionsUntil && now - lastCaptions > 2500) {
                noCaptions();
                lastCaptions = now;
            }
            const raw = useTimestampStoreBase.getState().timestamp;
            const { speed, status } = usePlayerStoreBase.getState().player;
            const playing = status === PlayerStatus.PLAYING;
            const songRate = speed > 0 ? speed : 1;
            // the song position arrives about twice a second and a little unevenly, so it is
            // smoothed into a steady clock; a big jump (seek, new song) is taken as it is
            if (clock >= 0 && playing) clock += ((now - clockAt) / 1000) * songRate;
            clockAt = now;
            if (raw !== lastRaw) {
                lastRaw = raw;
                clock = clock < 0 || Math.abs(raw - clock) > 1 ? raw : clock + (raw - clock) * 0.25;
            }
            const target = clock + offsetRef.current;
            const videoPlaying = yt.state === YT_PLAYING;
            const videoTime = yt.time + (videoPlaying ? ((now - yt.at) / 1000) * yt.rate : 0);

            if (target < 0 || (yt.duration && target > yt.duration)) {
                if (videoPlaying) command('pauseVideo');
                return;
            }
            if (playing && !videoPlaying && yt.state !== YT_BUFFERING && now - lastCommand > 800) {
                command('playVideo');
                lastCommand = now;
            }
            if (!playing && videoPlaying) command('pauseVideo');
            if (yt.state === YT_BUFFERING || now < settleUntil) return;
            if (playing && !videoPlaying) return;

            const drift = videoTime - target;
            // the speed: exact when YouTube has it, otherwise the step below or above, whichever
            // brings the video back to the song
            const exact = yt.rates.find((r) => Math.abs(r - songRate) < 0.001);
            let rate = exact ?? songRate;
            if (!exact) {
                const lo = [...yt.rates].reverse().find((r) => r < songRate) ?? yt.rates[0];
                const hi = yt.rates.find((r) => r > songRate) ?? yt.rates[yt.rates.length - 1];
                rate =
                    drift > 0.04
                        ? lo
                        : drift < -0.04
                          ? hi
                          : wantRate === lo || wantRate === hi
                            ? wantRate
                            : lo;
            }
            if (rate !== wantRate && yt.heard > 0) {
                wantRate = rate;
                command('setPlaybackRate', [rate]);
            }

            if (measure && videoPlaying) {
                // how far behind the song the video came out of the last seek
                lead = Math.min(1.5, Math.max(0, lead - drift));
                measure = false;
            }
            // between speed steps small drifts are corrected by the speed, so only a real gap seeks
            const limit = exact ? (playing ? 0.35 : 0.2) : 1.2;
            offBeats = Math.abs(drift) > limit ? offBeats + 1 : 0;
            if (offBeats >= 2) {
                const to = target + (playing ? lead : 0);
                command('seekTo', [to, true]);
                yt.time = to;
                yt.at = now;
                settleUntil = now + 1200;
                measure = playing;
                offBeats = 0;
            }
        };
        const sync = setInterval(tick, 200);
        return () => {
            window.removeEventListener('message', onMessage);
            clearInterval(sync);
        };
    }, [frame, offsetRef]);
};

const ytParams = (start: number) =>
    `enablejsapi=1&mute=1&autoplay=1&controls=0&rel=0&playsinline=1&disablekb=1&modestbranding=1&cc_load_policy=0&cc_lang_pref=zxx&iv_load_policy=3&start=${start}`;

// the video's still picture (YouTube's)
export const thumb = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

// ---------- Hermes Music's own copy of the video (Hermes 3.13+) ----------
// A plain <video> is far lighter and smoother than YouTube's player: no YouTube buttons, any speed, exact
// seeking. Hermes makes the copy the first time a video is watched; until then YouTube's player stands in.
type VideoFileState = { error?: string; status: 'failed' | 'preparing' | 'ready' };
export const useVideoFile = (videoId?: string) => {
    const url = useHermesUrl();
    return useQuery({
        enabled: !!url && /^[\w-]{11}$/.test(videoId || ''),
        queryFn: async ({ signal }) => {
            const res = await fetch(`${url}/api/videos/file/status?id=${videoId}`, { signal });
            if (!res.ok) return { status: 'failed' } as VideoFileState; // an older Hermes Music
            return (await res.json()) as VideoFileState;
        },
        queryKey: ['hermes-video-file', url, videoId],
        refetchInterval: (query) => (query.state.data?.status === 'preparing' ? 4000 : false),
        retry: false,
        staleTime: 10 * 60 * 1000,
    });
};

// keeps a muted <video> in step with the song: small differences are evened out by its speed, big ones seek
const SyncedVideo = ({
    offsetRef,
    onFail,
    poster,
    src,
}: {
    offsetRef: RefObject<number>;
    onFail: () => void;
    poster?: string;
    src: string;
}) => {
    const ref = useRef<HTMLVideoElement>(null);
    useEffect(() => {
        const v = ref.current;
        if (!v) return undefined;
        v.muted = true;
        v.setAttribute('muted', '');
        let raw = useTimestampStoreBase.getState().timestamp;
        let at = performance.now();
        const unsubscribe = useTimestampStoreBase.subscribe((state) => {
            raw = state.timestamp;
            at = performance.now();
        });
        // Linux (WebKitGTK): every seek and every speed change empties the video's pipeline (the picture stops or
        // goes black), and the video comes out of a seek late, which asked for the next one, without end
        const linux = desktopInfo().platform === 'linux';
        let lead = 0;
        let settled = 0;
        let measure = false;
        const tick = () => {
            if (!v.duration || Number.isNaN(v.duration)) return;
            if (linux && v.seeking) return;
            const { speed, status } = usePlayerStoreBase.getState().player;
            const rate = speed > 0 ? speed : 1;
            const playing = status === PlayerStatus.PLAYING;
            const target =
                raw +
                (playing ? ((performance.now() - at) / 1000) * rate : 0) +
                (offsetRef.current ?? 0);
            const want = Math.min(Math.max(0, target), v.duration - 0.05);
            const drift = v.currentTime - want;
            if (!playing || target < 0 || target >= v.duration) {
                if (!v.paused) v.pause();
                if (Math.abs(drift) > 0.15) v.currentTime = want;
                return;
            }
            if (linux) {
                // no small speed changes, and a seek aims ahead by as much as the last one came out late
                if (v.playbackRate !== rate) v.playbackRate = rate;
                const now = performance.now();
                if (now > settled) {
                    // (a bigger gap is a skip in the song, not lateness)
                    if (measure && Math.abs(drift) < 3)
                        lead = Math.min(1.5, Math.max(0, lead - drift));
                    measure = Math.abs(drift) > 0.35;
                    if (measure) {
                        v.currentTime = Math.min(want + lead, v.duration - 0.05);
                        settled = now + 1500;
                    }
                }
            } else if (Math.abs(drift) > 0.6) {
                v.currentTime = want;
                v.playbackRate = rate;
            } else {
                v.playbackRate =
                    Math.abs(drift) > 0.04 ? rate * Math.min(1.1, Math.max(0.9, 1 - drift)) : rate;
            }
            if (v.paused) v.play().catch(() => {});
        };
        const timer = setInterval(tick, 250);
        v.addEventListener('loadedmetadata', tick);
        return () => {
            clearInterval(timer);
            v.removeEventListener('loadedmetadata', tick);
            unsubscribe();
        };
    }, [offsetRef, src]);
    return (
        <video
            muted
            onError={onFail}
            playsInline
            poster={poster}
            preload="auto"
            ref={ref}
            src={src}
        />
    );
};

// YouTube's player, kept in step by the sync engine (while Hermes Music makes its copy, or if it can't)
const YouTubeFrame = ({
    offsetRef,
    title,
    videoId,
}: {
    offsetRef: RefObject<number>;
    title: string;
    videoId: string;
}) => {
    const frame = useRef<HTMLIFrameElement>(null);
    // start where the song already is, so it doesn't open with a big jump
    const [start] = useState(() =>
        Math.max(
            0,
            Math.floor(useTimestampStoreBase.getState().timestamp + (offsetRef.current ?? 0)),
        ),
    );
    useVideoSync(frame, offsetRef);
    return (
        <iframe
            allow="autoplay; encrypted-media"
            ref={frame}
            referrerPolicy="strict-origin-when-cross-origin"
            src={`https://www.youtube-nocookie.com/embed/${videoId}?${ytParams(start)}`}
            tabIndex={-1}
            title={title}
        />
    );
};

// the picture: Hermes Music's copy when it has one, else YouTube's player
export const VideoSurface = ({
    offsetRef,
    title,
    videoId,
}: {
    offsetRef: RefObject<number>;
    title: string;
    videoId: string;
}) => {
    const url = useHermesUrl();
    const file = useVideoFile(videoId).data;
    const [broken, setBroken] = useState(false);
    const linux = desktopInfo().platform === 'linux';
    if (file?.status === 'ready' && !broken) {
        return (
            <SyncedVideo
                offsetRef={offsetRef}
                onFail={() => setBroken(true)}
                poster={linux ? thumb(videoId) : undefined}
                src={`${url}/api/videos/file?id=${videoId}`}
            />
        );
    }
    // Linux (WebKitGTK): YouTube refuses its player there, so show the video's picture until Hermes
    // Music has its own copy (a video element so it is placed like one)
    if (linux) {
        return <video muted playsInline poster={thumb(videoId)} title={title} />;
    }
    return <YouTubeFrame key={videoId} offsetRef={offsetRef} title={title} videoId={videoId} />;
};

// ---------- the video behind the Sour Stage (muted, in step with the song, no controls) ----------
export const VideoBackdrop = ({ blur, video }: { blur: boolean; video: MusicVideo }) => {
    const offsetRef = useRef(video.offset ?? 0);
    useEffect(() => {
        offsetRef.current = video.offset ?? 0;
    }, [video.offset]);
    return (
        <div aria-hidden className={blur ? styles.backdropBlur : styles.backdrop}>
            <VideoSurface
                offsetRef={offsetRef}
                title="Music video (background)"
                videoId={video.videoId}
            />
        </div>
    );
};
