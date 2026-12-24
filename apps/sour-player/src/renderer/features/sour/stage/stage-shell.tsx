import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

import styles from './sour-stage.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { useVideoWindow } from '/@/renderer/features/hermes-video/components/video-state';
import { VideoBackdrop } from '/@/renderer/features/hermes-video/components/video-sync';
import { type MusicVideo } from '/@/renderer/features/hermes-video/hooks/use-music-video';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { useStageBackground } from '/@/renderer/features/sour/components/customize';
import { StageCredits } from '/@/renderer/features/sour/components/extras104';
import { isNativeApp } from '/@/renderer/features/sour/mobile/android';
import { deafTo, onTop } from '/@/renderer/features/sour/mobile/on-top';
import { usePhoneStore } from '/@/renderer/features/sour/mobile/phone-store';
import { LIGHTNING_EVENT, stormy, useAmbience } from '/@/renderer/features/sour/stage/ambience';
import { usePlayContext } from '/@/renderer/features/sour/stage/play-context';
import { Scene } from '/@/renderer/features/sour/stage/scenes';
import { StageDock } from '/@/renderer/features/sour/stage/stage-dock';
import { type StageMode, useStageLook } from '/@/renderer/features/sour/stage/stage-look';
import { LyricsTools, useStageLyrics } from '/@/renderer/features/sour/stage/stage-lyrics';
import {
    CoverMode,
    LyricsMode,
    useCalm,
    VideoMode,
} from '/@/renderer/features/sour/stage/stage-modes';
import { toggleStage } from '/@/renderer/features/sour/stage/stage-store';
import { StageTopBar } from '/@/renderer/features/sour/stage/stage-topbar';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { useSongVideo } from '/@/renderer/features/sour/versions/version-video';
import {
    makeLevels,
    readLevels,
    useLevelSource,
} from '/@/renderer/features/sour/visualizer/levels';
import { useFastAverageColor } from '/@/renderer/hooks';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import { usePlayerSong, usePlayerStatus } from '/@/renderer/store/player.store';
import { LibraryItem } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

// Sour Player 0.17: the Sour Stage. A backdrop (the cover's colours, a playlist's picture, your own picture or the
// music video), the top bar (Lyrics | Video | Cover, Look, Sound, Close), the mode, and the dock.
//
// On computers it sits under the window's title bar: --titlebar-h says how tall that is (0px when there is
// none; the Electron title bar and the Tauri one set it), and above the player bar: --stage-bottom (90px unless a
// look says otherwise). On phones it is the full screen player and covers everything.

const hapticsOn = () => usePhoneStore.getState().settings.haptics && isNativeApp();

interface Theme {
    focusX?: number;
    focusY?: number;
    id: string;
    image: number;
    zoom?: number;
}

// The cover, 24 by 24 pixels, stretched over the Stage: a soft glow that costs nothing to draw (a canvas can show
// a picture from the music server even when it can't read its pixels). A new cover fades in over the old one.
const StageGlow = ({ src }: { src: string }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const img = new Image();
        let frame = 0;
        img.onload = () => {
            const ctx = ref.current?.getContext('2d');
            if (!ctx) return;
            let step = 0;
            const blend = () => {
                step += 1;
                ctx.globalAlpha = step >= 24 ? 1 : 0.14;
                ctx.drawImage(img, 0, 0, 24, 24);
                if (step < 24) frame = requestAnimationFrame(blend);
            };
            blend();
        };
        img.src = src;
        return () => {
            img.onload = null;
            cancelAnimationFrame(frame);
        };
    }, [src]);
    return (
        <canvas
            aria-hidden
            className={clsx(styles.glow, 'sour-deco')}
            height={24}
            ref={ref}
            width={24}
        />
    );
};

// what's behind everything: the music video (Look > Music video), a themed playlist's picture, your own Stage
// picture (Sour Studio > Customize), or the cover's glow
const StageBackdrop = ({
    blur,
    cover,
    video,
}: {
    blur: boolean;
    cover?: null | string;
    video?: MusicVideo | null;
}) => {
    const hermes = useHermesUrl();
    // playing from a playlist with its own background picture (playlist Theme)
    const contextPlaylist = usePlayContext((s) => s.playlistId);
    const themes = useQuery({
        enabled: !!hermes && !!contextPlaylist,
        queryFn: async () => {
            const res = await fetch(`${hermes}/api/playlist-themes`);
            const json = res.ok ? await res.json() : [];
            return (Array.isArray(json) ? json : []) as Theme[];
        },
        queryKey: ['sour-playlist-themes', hermes],
        retry: false,
        staleTime: 60000,
    }).data;
    const themed = themes?.find((t) => t.id === contextPlaylist && t.image);
    const stageBg = useStageBackground();
    const picture = themed
        ? `${hermes}/api/playlist-themes/${encodeURIComponent(themed.id)}/image?v=${themed.image}`
        : stageBg;
    return (
        <div aria-hidden className={styles.backdrop}>
            {video ? (
                <VideoBackdrop blur={blur} key={video.videoId} video={video} />
            ) : picture ? (
                <div
                    className={styles.picture}
                    style={{
                        backgroundImage: `url("${picture}")`,
                        backgroundPosition: `${themed?.focusX ?? 50}% ${themed?.focusY ?? 50}%`,
                        transform:
                            (themed?.zoom ?? 100) > 100
                                ? `scale(${(themed?.zoom ?? 100) / 100})`
                                : undefined,
                        transformOrigin: `${themed?.focusX ?? 50}% ${themed?.focusY ?? 50}%`,
                    }}
                />
            ) : (
                cover && <StageGlow src={cover} />
            )}
            <div className={styles.vignette} />
        </div>
    );
};

// Stormy night: lightning flickers in the Stage, as bright as the strike is close (the thunder follows)
const Lightning = () => {
    const ambience = useAmbience((s) => s.kind);
    const [flash, setFlash] = useState({ n: 0, power: 0.6, x: 70 });
    useEffect(() => {
        const on = (e: Event) => {
            const d = (e as CustomEvent<{ power?: number; x?: number }>).detail ?? {};
            setFlash((f) => ({ n: f.n + 1, power: d.power ?? 0.6, x: d.x ?? 70 }));
        };
        window.addEventListener(LIGHTNING_EVENT, on);
        return () => window.removeEventListener(LIGHTNING_EVENT, on);
    }, []);
    if (!flash.n || !stormy(ambience)) return null;
    return (
        <div
            className={styles.lightning}
            key={flash.n}
            style={{ '--power': flash.power, '--x': `${flash.x}%` } as CSSProperties}
        />
    );
};

// Escape closes the Stage. (0.16.2) Escape belongs to whatever is on top: a sheet or menu opened from here closes
// first (on phones Back sends one Escape, and it closed the sheet and Now Playing together). What is on top, and
// whether it hears this key, is judged as the key arrives: by the time it has gone round, that thing may already
// be gone (a select's list has closed, and its box no longer says that it owned one). A pop-over that can't hear
// this key doesn't count - Now Playing closes, as it always did
const useEscapeCloses = () => {
    useEffect(() => {
        const taken = (e: KeyboardEvent) => {
            const top = onTop();
            return !!top && !deafTo(top, e.target as Element | null);
        };
        let held: boolean | null = null;
        const before = (e: KeyboardEvent) => {
            if (e.key === 'Escape') held = taken(e);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            const theirs = held ?? taken(e);
            held = null;
            if (theirs) return;
            toggleStage(false);
        };
        window.addEventListener('keydown', before, true);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('keydown', before, true);
            window.removeEventListener('keydown', onKey);
        };
    }, []);
};

// Computers: going to a page (the artist or album in the deck, "Go to artist"...) closes the Stage, which covers it.
// Not when the page underneath only changed its own filters.
const useLeavesWithPage = (enabled: boolean) => {
    const location = useLocation();
    const last = useRef(location);
    useEffect(() => {
        const before = last.current;
        last.current = location;
        if (!enabled || before.key === location.key) return;
        if (before.pathname === location.pathname && before.search !== location.search) return;
        toggleStage(false);
    }, [enabled, location]);
};

// The covers give a little bump on every beat (anything marked data-beat), and phones can feel it (Settings >
// Phone)
const useBeat = (root: { current: HTMLDivElement | null }) => {
    useLevelSource();
    useEffect(() => {
        const levels = makeLevels();
        let frame = 0;
        let pulse = 0;
        let shown = -1;
        let last = 0;
        let lastBuzz = 0;
        const tick = (now: number) => {
            frame = requestAnimationFrame(tick);
            if (now - last < 33) return;
            last = now;
            readLevels(levels, now);
            pulse = levels.beat ? 1 : pulse * 0.78;
            if (pulse < 0.01) pulse = 0;
            if (levels.beat && hapticsOn() && now - lastBuzz > 220) {
                lastBuzz = now;
                navigator.vibrate?.(18);
            }
            if (root.current && Math.abs(pulse - shown) > 0.02) {
                shown = pulse;
                for (const el of root.current.querySelectorAll<HTMLElement>('[data-beat]'))
                    el.style.setProperty('--beat', pulse.toFixed(2));
            }
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [root]);
};

// Computers: while a song plays and the mouse rests, the Stage's buttons fade away (they come back with the
// mouse). Not while a menu or sheet is open, or the mouse is on the buttons.
const useIdle = (enabled: boolean) => {
    const [idle, setIdle] = useState(false);
    useEffect(() => {
        if (!enabled) {
            setIdle(false);
            return undefined;
        }
        let timer = 0;
        const rest = () => {
            if (onTop() || document.querySelector('[data-stage-chrome]:hover')) {
                timer = window.setTimeout(rest, 1500);
                return;
            }
            setIdle(true);
        };
        const wake = () => {
            setIdle(false);
            window.clearTimeout(timer);
            timer = window.setTimeout(rest, 3500);
        };
        wake();
        const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
        for (const name of events) window.addEventListener(name, wake, { passive: true });
        return () => {
            window.clearTimeout(timer);
            for (const name of events) window.removeEventListener(name, wake);
        };
    }, [enabled]);
    return idle;
};

export const StageView = () => {
    const song = usePlayerSong();
    // phones: the Stage is the full screen player too
    const phone = useIsMobile();
    const calm = useCalm();
    const playing = usePlayerStatus() === PlayerStatus.PLAYING;
    const lyricStyle = useSourStore((s) => s.look.lyricStyle);
    const scene = useSourStore((s) => s.look.stageScene);
    const mode = useStageLook((s) => s.mode);
    const behindOn = useStageLook((s) => s.behind);
    const blur = useStageLook((s) => s.blur);
    const root = useRef<HTMLDivElement>(null);

    // the song's music video (Hermes Music): Video mode shows it, and it can play behind the other two
    const { data: video, isFetching: findingVideo } = useSongVideo(song);
    // Video mode for a song without a video shows the lyrics (and goes back to the video with the next one that
    // has one); while the next song's video is still being looked up, Video mode waits for it
    const shown: StageMode =
        mode === 'video' && !video && !(findingVideo && song) ? 'lyrics' : mode;
    const behind = behindOn && shown !== 'video' && !!video;
    // one video at a time: the small window closes while the Stage shows it
    useEffect(() => {
        if ((shown === 'video' && video) || behind) useVideoWindow.setState({ floating: false });
    }, [behind, shown, video]);

    const cover = useItemImageUrl({
        id: song?.imageId || undefined,
        itemType: LibraryItem.SONG,
        type: 'fullScreenPlayer',
    });
    // (0.17.3) the colour comes from the small cover: the full-size one (often the original file) was decoded
    // on the main thread at every song change, and the colour is taken from 100 px anyway
    const smallCover = useItemImageUrl({
        id: song?.imageId || undefined,
        itemType: LibraryItem.SONG,
        type: 'table',
    });
    const { background } = useFastAverageColor({
        algorithm: 'dominant',
        src: smallCover || null,
        srcLoaded: true,
    });
    const color = background || 'rgb(60, 50, 20)';
    const lyrics = useStageLyrics(song);

    useEscapeCloses();
    useLeavesWithPage(!phone);
    useBeat(root);
    const idle = useIdle(!phone && playing);

    return (
        <div
            className={clsx(styles.stage, { [styles.phone]: phone })}
            data-calm={calm ? '' : undefined}
            data-idle={idle ? '' : undefined}
            data-mode={shown}
            ref={root}
            style={{ '--stage-color': color } as CSSProperties}
        >
            <StageBackdrop blur={blur} cover={cover} video={behind ? video : null} />
            <Scene className={styles.scene} scene={scene} />
            <Lightning />
            <StageTopBar hasVideo={!!video} mode={shown} phone={phone} />
            {/* the lyrics tools (timing, other lyrics, translate, karaoke...): shown in Lyrics mode, and always
                there, so karaoke keeps going in the other modes */}
            <div
                className={clsx(styles.toolsRow, { [styles.toolsAway]: shown !== 'lyrics' })}
                data-stage-chrome=""
            >
                <LyricsTools
                    karaoke={lyricStyle === 'karaoke'}
                    noLyrics={lyrics.noLyrics}
                    offsetMs={lyrics.offset}
                    song={song}
                    version={lyrics.version}
                />
            </div>
            <main className={styles.body}>
                {shown === 'lyrics' && (
                    <LyricsMode cover={cover} lyrics={lyrics} phone={phone} song={song} />
                )}
                {shown === 'video' && (
                    <VideoMode cover={cover} lyrics={lyrics} song={song} video={video} />
                )}
                {shown === 'cover' && (
                    <CoverMode color={color} cover={cover} phone={phone} song={song} />
                )}
            </main>
            <StageDock color={color} cover={cover} mode={shown} phone={phone} />
            <StageCredits />
        </div>
    );
};
