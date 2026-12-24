import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';

import styles from './sour-stage.module.css';

import { queryKeys } from '/@/renderer/api/query-keys';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { lyricsQueries, type LyricsQueryResult } from '/@/renderer/features/lyrics/api/lyrics-api';
import { useWordLyrics, wordCuesFor } from '/@/renderer/features/lyrics/api/word-lyrics';
import { openLyricSearchModal } from '/@/renderer/features/lyrics/components/lyrics-search-form';
import {
    DuetButton,
    RecordButton,
    SaveLineButton,
    ShareCardButton,
} from '/@/renderer/features/sour/components/extras104';
import { HotTake } from '/@/renderer/features/sour/components/social10';
import { heldVolume, useVolumeFree } from '/@/renderer/features/sour/mobile/app-volume';
import { setKaraokeOff } from '/@/renderer/features/sour/stage/karaoke-off';
import {
    myLanguage,
    useCanTranslate,
    useLineTranslations,
    useTranslateLyrics,
} from '/@/renderer/features/sour/stage/translate';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { useOriginalShift } from '/@/renderer/features/sour/versions/versions';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { Icon } from '/@/shared/components/icon/icon';
import { toast } from '/@/shared/components/toast/toast';
import {
    type LyricsOverride,
    type QueueSong,
    type SynchronizedLyrics,
} from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

export interface Line {
    cues?: { endMs: number; startMs: number; text: string }[];
    startMs: number;
    text: string;
}

const LRC = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?]/g;

// lyrics from the shared lyrics query, as timed lines (or plain lines without times)
export const toLines = (lyrics: unknown): { lines: Line[]; synced: boolean } => {
    if (Array.isArray(lyrics)) {
        const lines = (lyrics as SynchronizedLyrics)
            .filter((l) => typeof l?.startMs === 'number')
            .map((l) => ({
                cues: l.cueLines?.flatMap((c) =>
                    (c.words ?? []).map((w) => ({
                        endMs: w.endMs,
                        startMs: w.startMs,
                        text: w.text,
                    })),
                ),
                startMs: l.startMs,
                text: l.text,
            }));
        return { lines, synced: true };
    }
    if (typeof lyrics !== 'string' || !lyrics.trim()) return { lines: [], synced: false };
    const timed: Line[] = [];
    for (const raw of lyrics.split(/\r?\n/)) {
        const stamps = [...raw.matchAll(LRC)];
        const text = raw.replace(LRC, '').trim();
        for (const m of stamps) {
            const ms =
                Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number((m[3] || '0').padEnd(3, '0'));
            timed.push({ startMs: ms, text });
        }
    }
    if (timed.length) return { lines: timed.sort((a, b) => a.startMs - b.startMs), synced: true };
    return {
        lines: lyrics
            .split(/\r?\n/)
            .filter((l) => l.trim())
            .map((text) => ({ startMs: -1, text })),
        synced: false,
    };
};

// Everything the Sour Stage knows about the song's lyrics: the lines (with word timings from Hermes Music when it
// has them), the timing fix, translations, and whether the song has no lyrics at all
export const useStageLyrics = (song?: QueueSong) => {
    const { data, isFetched: lyricsFetched } = useQuery(
        lyricsQueries.songLyrics(
            {
                options: { enabled: !!song?.id },
                query: { songId: song?.id || '' },
                serverId: song?._serverId || '',
            },
            song,
        ),
    );
    const selected = data?.selected as null | undefined | { lyrics?: unknown };
    // word-by-word timing from Hermes Music (its timed lines when the song has none of its own)
    const wordQuery = useWordLyrics(song);
    const wordLines = wordQuery.data;
    const { lines, synced } = useMemo(() => {
        const base = toLines(selected?.lyrics);
        if (!wordLines) return base;
        if (!base.synced) {
            return {
                lines: wordLines.map((w) => ({
                    cues: w.words.map(([startMs, endMs, text]) => ({ endMs, startMs, text })),
                    startMs: w.start,
                    text: w.text,
                })),
                synced: true,
            };
        }
        if (base.lines.some((l) => l.cues?.length)) return base;
        const cues = wordCuesFor(base.lines, wordLines);
        if (!cues) return base;
        return {
            lines: base.lines.map((l, i) => (cues[i]?.length ? { ...l, cues: cues[i] } : l)),
            synced: true,
        };
    }, [selected, wordLines]);
    // the lyrics' own offset plus the fix saved for this song on Hermes Music
    const sharedOffset = useSharedLyricOffset(song);
    // (0.15) a version of the song: the lyrics are timed to the original
    const version = useOriginalShift(song);
    const offset =
        (data?.selectedOffsetMs ?? 0) +
        sharedOffset -
        (version.inStep ? Math.round(version.shift * 1000) : 0);
    // karaoke stays off by itself for songs without lyrics
    const noLyrics = lyricsFetched && !wordQuery.isLoading && lines.length === 0;
    const translated = useLineTranslations(song, lines);
    return {
        lines,
        loading: !lyricsFetched || wordQuery.isLoading,
        noLyrics,
        offset,
        synced,
        translated,
        version: { inStep: version.inStep, shift: version.shift },
    };
};

export type StageLyrics = ReturnType<typeof useStageLyrics>;

// the line being sung (-1 before the first one, and for lyrics without times). Only re-renders when the line
// changes, not on every tick of the clock
export const useCurrentLine = (lines: Line[], synced: boolean, offsetMs: number) =>
    useTimestampStoreBase((state) => {
        if (!synced) return -1;
        const nowMs = state.timestamp * 1000 + offsetMs;
        let current = -1;
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].startMs <= nowMs + 150) current = i;
        }
        return current;
    });

// The song position, smooth: the player only reports it about twice a second, which made karaoke
// words light up in jumps. In between it's worked out from the clock (about 30 times a second).
export const useSmoothMs = (offsetMs: number) => {
    const [ms, setMs] = useState(
        () => useTimestampStoreBase.getState().timestamp * 1000 + offsetMs,
    );
    useEffect(() => {
        let raw = useTimestampStoreBase.getState().timestamp;
        let at = performance.now();
        let shown = raw;
        const unsubscribe = useTimestampStoreBase.subscribe((state) => {
            raw = state.timestamp;
            at = performance.now();
        });
        let frame = 0;
        let last = 0;
        const loop = (now: number) => {
            frame = requestAnimationFrame(loop);
            if (now - last < 33) return;
            last = now;
            const { speed, status } = usePlayerStoreBase.getState().player;
            const playing = status === PlayerStatus.PLAYING;
            let t = raw + (playing ? ((now - at) / 1000) * (speed > 0 ? speed : 1) : 0);
            // a report that lands a little behind the estimate shouldn't make words un-light
            if (t < shown && shown - t < 0.35) t = shown;
            shown = t;
            setMs(t * 1000 + offsetMs);
        };
        frame = requestAnimationFrame(loop);
        return () => {
            cancelAnimationFrame(frame);
            unsubscribe();
        };
    }, [offsetMs]);
    return ms;
};

// when each word is sung: the lyrics' own word timings, or the line's time shared out by letters
const timedWords = (line: Line, next?: Line) => {
    if (line.cues?.length) {
        return line.cues.map((c, i, all) => ({
            end: c.endMs > c.startMs ? c.endMs : (all[i + 1]?.startMs ?? c.startMs + 400),
            start: c.startMs,
            text: c.text,
        }));
    }
    const gap = (next ? next.startMs : line.startMs + 5000) - line.startMs;
    // people finish a line a little before the next one starts
    const length = Math.min(9000, Math.max(700, gap * 0.88));
    const tokens = line.text.split(/(\s+)/).filter((t) => t.length);
    // a word takes about as long as it has syllables (plus a breath), which tracks singing much
    // better than counting letters
    const weight = (t: string) =>
        t.trim() ? (t.toLowerCase().match(/[aeiouy]+/g)?.length || 1) + 0.6 : 0;
    const total = tokens.reduce((n, t) => n + weight(t), 0) || 1;
    let at = line.startMs;
    return tokens.map((text) => {
        const span = (weight(text) / total) * length;
        const word = { end: at + span, start: at, text };
        at += span;
        return word;
    });
};

// Karaoke: each word fills with colour as it's sung
export const KaraokeLine = ({
    line,
    next,
    offsetMs,
}: {
    line: Line;
    next?: Line;
    offsetMs: number;
}) => {
    const nowMs = useSmoothMs(offsetMs);
    const words = useMemo(() => timedWords(line, next), [line, next]);
    return (
        <>
            {words.map((w, i) => {
                const fill = Math.min(
                    1,
                    Math.max(0, (nowMs - w.start) / Math.max(1, w.end - w.start)),
                );
                return (
                    <span
                        className={styles.word}
                        key={`${i}-${w.start}`}
                        style={{ '--fill': `${Math.round(fill * 100)}%` } as CSSProperties}
                    >
                        {w.text}
                    </span>
                );
            })}
        </>
    );
};

const plainTitle = (name: string) =>
    name.replace(/\s*[([](instrumental|karaoke|off vocal)[^)\]]*[)\]]/i, '').trim();
// The volume the player had before karaoke turned it down (kept so a restart mid-song can't leave
// the app silent)
const SAVED_VOLUME = 'sour-karaoke-volume';
export const restoreKaraokeVolume = () => {
    try {
        const saved = localStorage.getItem(SAVED_VOLUME);
        if (saved === null) return;
        localStorage.removeItem(SAVED_VOLUME);
        usePlayerStoreBase.getState().setVolume(Number(saved) || 50);
    } catch {
        // no storage: nothing was saved either
    }
};

// Karaoke: the vocals fade out. The song's instrumental (Hermes Music's /karaoke keeps them in a
// hidden folder, they never show up as songs) plays from Hermes Music in step with the song while
// the song itself is turned all the way down; leaving karaoke fades the song back in.
const KaraokeBacking = ({
    noLyrics,
    song,
    version,
}: {
    noLyrics: boolean;
    song: QueueSong;
    version: { inStep: boolean; shift: number };
}) => {
    const url = useHermesUrl();
    const me = useSourStore((state) => state.me);
    const title = plainTitle(song.name);
    const query = `artist=${encodeURIComponent(song.artistName || '')}&title=${encodeURIComponent(title)}`;
    const [asked, setAsked] = useState(false);
    const [on, setOn] = useState(false);
    // (0.15) karaoke anyway, for a song without lyrics (this time only)
    const [anyway, setAnyway] = useState(false);
    // the instrumental is the original's: a version of the song shifts it (kept in a ref, the sync loop reads it)
    const shiftRef = useRef(version.shift);
    shiftRef.current = version.inStep ? version.shift : 0;
    // instrumentals often start a touch earlier or later than the album version: your nudge for
    // this song (seconds), remembered
    const nudgeKey = `sour-karaoke-nudge:${song.id}`;
    const [nudge, setNudge] = useState(() => {
        try {
            return Number(localStorage.getItem(nudgeKey)) || 0;
        } catch {
            return 0;
        }
    });
    const nudgeRef = useRef(nudge);
    // guide vocal: how much of the singer stays in (0 = none), remembered
    const [guide, setGuide] = useState(() => {
        try {
            return Number(localStorage.getItem('sour-karaoke-guide')) || 0;
        } catch {
            return 0;
        }
    });
    const guideRef = useRef(guide);
    guideRef.current = guide;
    // practice mixes (AI karaoke songs): no drums, no bass, vocals only
    const [mix, setMix] = useState('');
    const mixes = useQuery({
        enabled: !!url,
        queryFn: async () => {
            const res = await fetch(`${url}/api/karaoke/mixes?${query}`);
            return res.ok ? ((await res.json()).mixes as string[]) : [];
        },
        queryKey: ['sour-karaoke-mixes', url, query],
        retry: false,
    }).data;
    const shift = (by: number) => {
        const next = Math.round((nudgeRef.current + by) * 100) / 100;
        nudgeRef.current = next;
        setNudge(next);
        try {
            localStorage.setItem(nudgeKey, String(next));
        } catch {
            // not remembered then
        }
    };
    const check = useQuery({
        enabled: !!url,
        queryFn: async () => {
            const res = await fetch(`${url}/api/karaoke?${query}`);
            if (!res.ok) return { available: false, off: false };
            return (await res.json()) as { available: boolean; gain?: number; off?: boolean };
        },
        queryKey: ['sour-karaoke', url, query],
        // once asked for, keep looking until Hermes Music has it
        refetchInterval: (q) => (asked && !q.state.data?.available ? 15000 : false),
        retry: false,
    });
    // (0.15) no karaoke for this song (switched off for everyone), none without lyrics (unless asked for this
    // time), and none for a version that doesn't line up with the original (the instrumental can't follow it)
    const off = !!check.data?.off;
    const blocked = off || (noLyrics && !anyway) || !version.inStep;
    const available = !!check.data?.available && !blocked;
    // how much quieter (or louder) the instrumental has to play to match the song (Hermes Music
    // measures both)
    const gain = check.data?.gain && check.data.gain > 0 ? check.data.gain : 1;

    useEffect(() => {
        if (!available || !url) return undefined;
        const audio = new Audio(`${url}/api/karaoke/file?${query}${mix ? `&mix=${mix}` : ''}`);
        audio.preload = 'auto';
        audio.volume = 0;
        const player = () => usePlayerStoreBase.getState();
        // (the phone apps play at full whatever the app's volume says: karaoke starts from what is heard, and
        // the app's volume counts while it runs)
        const original = heldVolume(player().player.volume);
        useVolumeFree.setState({ on: true });
        try {
            if (localStorage.getItem(SAVED_VOLUME) === null) {
                localStorage.setItem(SAVED_VOLUME, String(original));
            }
        } catch {
            // fine without the safety net
        }
        let level = 0; // 0 = the song, 1 = the instrumental
        let lastRaw = -1;
        let lastAt = 0;
        let stopped = false;
        const timer = window.setInterval(() => {
            const state = player().player;
            const playing = state.status === PlayerStatus.PLAYING;
            const rate = state.speed > 0 ? state.speed : 1;
            // the player reports its position about twice a second: work out where it is now
            const raw = useTimestampStoreBase.getState().timestamp;
            const clock = performance.now();
            if (raw !== lastRaw) {
                lastRaw = raw;
                lastAt = clock;
            }
            const at =
                raw +
                (playing ? ((clock - lastAt) / 1000) * rate : 0) +
                nudgeRef.current -
                shiftRef.current;
            const drift = audio.currentTime - at;
            if (audio.readyState >= 1 && at >= 0) {
                if (Math.abs(drift) > 0.25) {
                    audio.currentTime = at; // far off (a seek, or just started): jump
                    audio.playbackRate = rate;
                } else {
                    // a little off: catch up (or wait) by playing 3% faster or slower, no jump
                    audio.playbackRate = rate * (drift > 0.03 ? 0.97 : drift < -0.03 ? 1.03 : 1);
                }
            }
            if (playing && audio.paused) audio.play().catch(() => {});
            if (!playing && !audio.paused) audio.pause();
            // the crossfade (about a second), only once the instrumental can actually play
            const ready = audio.readyState >= 3;
            const target = stopped || !ready ? 0 : 1;
            if (level !== target) {
                level = Math.max(0, Math.min(1, level + (target > level ? 0.06 : -0.06)));
                audio.volume = Math.min(1, (original / 100) * level * gain);
                // a practice mix replaces the song; the instrumental keeps a little of the singer if you want
                const keep = mix ? 0 : guideRef.current;
                player().setVolume(Math.round(original * (1 - level) + original * level * keep));
                setOn(level > 0.5);
            }
        }, 50);
        return () => {
            stopped = true;
            window.clearInterval(timer);
            audio.pause();
            audio.removeAttribute('src');
            // the song comes straight back
            player().setVolume(original);
            useVolumeFree.setState({ on: false });
            try {
                localStorage.removeItem(SAVED_VOLUME);
            } catch {
                // nothing saved
            }
        };
    }, [available, gain, mix, query, url]);

    // the guide vocal slider moves the song's volume right away
    useEffect(() => {
        try {
            localStorage.setItem('sour-karaoke-guide', String(guide));
        } catch {
            // not remembered then
        }
    }, [guide]);

    const ask = async () => {
        try {
            const res = await fetch(`${url}/api/requests`, {
                body: JSON.stringify({
                    profile: me?.id,
                    query: `${song.artistName} - ${title}`,
                    type: 'karaoke',
                }),
                headers: { 'content-type': 'application/json' },
                method: 'POST',
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || `Hermes Music returned ${res.status}`);
            setAsked(true);
            toast.success({
                message: `Hermes Music is getting the instrumental of ${title} - the vocals fade out as soon as it's here`,
            });
        } catch (error) {
            toast.error({ message: (error as Error).message });
        }
    };

    const switchOff = (value: boolean) =>
        setKaraokeOff(url, song, value)
            .then(() =>
                toast.success({
                    message: value
                        ? `No karaoke for ${song.name} (for everyone)`
                        : `Karaoke is back on for ${song.name}`,
                }),
            )
            .catch((e: Error) => toast.error({ message: e.message }));

    if (!url || !check.isFetched) return null;
    if (off)
        return (
            <>
                <span
                    className={styles.offset}
                    title="Switched off for this song (no singing in it)"
                >
                    <Icon icon="microphone" /> No karaoke for this song
                </span>
                <button className={styles.textTool} onClick={() => switchOff(false)} type="button">
                    Turn it on
                </button>
            </>
        );
    if (!version.inStep)
        return (
            <span className={styles.offset}>
                <Icon icon="microphone" /> This version doesn&#39;t line up with the original, so
                karaoke can&#39;t follow it
            </span>
        );
    if (noLyrics && !anyway)
        return (
            <>
                <span className={styles.offset} title="Karaoke stays off for songs without lyrics">
                    <Icon icon="microphone" /> No lyrics, no karaoke
                </span>
                <button className={styles.textTool} onClick={() => setAnyway(true)} type="button">
                    Karaoke anyway
                </button>
                <button className={styles.textTool} onClick={() => switchOff(true)} type="button">
                    Never for this song
                </button>
            </>
        );
    const never = (
        <button
            className={styles.textTool}
            onClick={() => switchOff(true)}
            title="Nobody sings in this one: no karaoke for it (for everyone)"
            type="button"
        >
            <Icon icon="x" /> No karaoke for this song
        </button>
    );
    if (available) {
        return (
            <>
                <span
                    className={styles.offset}
                    title="The instrumental is playing instead of the song"
                >
                    <Icon icon="microphone" /> {on ? 'Vocals off' : 'Fading...'}
                </span>
                {never}
                <button
                    className={styles.textTool}
                    onClick={() => shift(-0.05)}
                    title="Music ahead of the lyrics or the beat? Pull the instrumental back"
                    type="button"
                >
                    music -
                </button>
                <span className={styles.offset} title="Instrumental timing for this song">
                    {nudge > 0 ? '+' : ''}
                    {nudge.toFixed(2)}s
                </span>
                <button
                    className={styles.textTool}
                    onClick={() => shift(0.05)}
                    title="Music behind? Push the instrumental forward"
                    type="button"
                >
                    music +
                </button>
                {!mix && (
                    <label
                        className={styles.offset}
                        title="Keep a little of the singer in, as a guide"
                    >
                        voice{' '}
                        <input
                            max={0.6}
                            min={0}
                            onChange={(e) => setGuide(Number(e.currentTarget.value))}
                            step={0.05}
                            style={{ verticalAlign: 'middle', width: 70 }}
                            type="range"
                            value={guide}
                        />
                    </label>
                )}
                {!!mixes?.length && (
                    <select
                        className={styles.textTool}
                        onChange={(e) => setMix(e.currentTarget.value)}
                        title="Practice: leave out one part"
                        value={mix}
                    >
                        <option value="">Karaoke</option>
                        <option value="nodrums">No drums</option>
                        <option value="nobass">No bass</option>
                        <option value="vocals">Vocals only</option>
                    </select>
                )}
            </>
        );
    }
    return (
        <>
            <button
                className={styles.textTool}
                disabled={asked}
                onClick={ask}
                title="Ask Hermes Music for this song's instrumental, so karaoke can drop the vocals"
                type="button"
            >
                <Icon icon="download" />{' '}
                {asked ? 'Getting the instrumental...' : 'Get the instrumental'}
            </button>
            {never}
        </>
    );
};

// lyrics timing and source (what used to be in the separate lyrics view)
// A lyrics timing fix per song, kept on Hermes Music for everyone (lyrics timed to another cut of the song,
// like Paparazzi's): added to the lyrics' own offset wherever Sour Player shows synced lyrics
const lyricOffsetKey = (url: string, song?: QueueSong) => [
    'lyric-offset',
    url,
    song?.artistName,
    song?.name,
];
export const useSharedLyricOffset = (song?: QueueSong) => {
    const url = useHermesUrl();
    return (
        useQuery({
            enabled: !!url && !!song?.name,
            queryFn: async () => {
                const q = new URLSearchParams({
                    artist: song?.artistName || '',
                    title: song?.name || '',
                });
                const res = await fetch(`${url}/api/lyrics/offset?${q}`);
                const json = res.ok ? await res.json() : { ms: 0 };
                return Number(json.ms) || 0;
            },
            queryKey: lyricOffsetKey(url, song),
            retry: false,
            staleTime: 5 * 60 * 1000,
        }).data ?? 0
    );
};

let offsetSave: ReturnType<typeof setTimeout> | undefined;

export const LyricsTools = ({
    karaoke,
    noLyrics = false,
    offsetMs,
    song,
    version = { inStep: true, shift: 0 },
}: {
    karaoke: boolean;
    noLyrics?: boolean;
    offsetMs: number;
    song?: QueueSong;
    version?: { inStep: boolean; shift: number };
}) => {
    const queryClient = useQueryClient();
    const url = useHermesUrl();
    const translateOn = useTranslateLyrics((s) => s.on);
    const translateMode = useTranslateLyrics((s) => s.mode);
    const canTranslate = useCanTranslate();
    if (!song?._serverId || !song.id) return null;
    const key = queryKeys.songs.lyrics(song._serverId, { songId: song.id });
    // the nudge is saved on Hermes Music for everyone (one save per pause in clicking)
    const shift = (by: number) => {
        if (!url) {
            queryClient.setQueryData<LyricsQueryResult>(key, (prev) =>
                prev ? { ...prev, selectedOffsetMs: (prev.selectedOffsetMs ?? 0) + by } : prev,
            );
            return;
        }
        const k = lyricOffsetKey(url, song);
        const ms = (queryClient.getQueryData<number>(k) ?? 0) + by;
        queryClient.setQueryData<number>(k, ms);
        clearTimeout(offsetSave);
        offsetSave = setTimeout(() => {
            fetch(`${url}/api/lyrics/offset`, {
                body: JSON.stringify({ artist: song.artistName, ms, title: song.name }),
                headers: { 'content-type': 'application/json' },
                method: 'POST',
            })
                .then((res) => {
                    if (!res.ok) throw new Error();
                    toast.success({ message: 'Lyrics timing saved for everyone' });
                })
                .catch(() => toast.error({ message: "Couldn't save the lyrics timing" }));
        }, 900);
    };
    const find = () =>
        openLyricSearchModal({
            artist: song.artistName,
            name: song.name,
            onSearchOverride: (params: LyricsOverride) => {
                queryClient.setQueryData<LyricsQueryResult>(key, (prev) =>
                    prev ? { ...prev, overrideSelection: params } : prev,
                );
                queryClient.invalidateQueries({ queryKey: key });
            },
        });
    return (
        <div className={styles.lyricTools}>
            <HotTake songId={song.id} />
            <SaveLineButton />
            <ShareCardButton />
            {karaoke && <DuetButton />}
            {karaoke && <RecordButton />}
            {canTranslate && (
                <button
                    className={styles.textTool}
                    onClick={() => useTranslateLyrics.getState().romanize()}
                    title="The same lyrics in Latin letters"
                    type="button"
                >
                    {translateOn && translateMode === 'romanize' ? 'Original script' : 'Romanize'}
                </button>
            )}
            {canTranslate && (
                <button
                    className={styles.textTool}
                    onClick={() => useTranslateLyrics.getState().toggle()}
                    title={`Show the lyrics in ${myLanguage()} under each line`}
                    type="button"
                >
                    {translateOn ? 'Original' : 'Translate'}
                </button>
            )}
            <button
                className={styles.textTool}
                onClick={() => shift(-500)}
                title="Lyrics too early? Show them later (saved for everyone)"
                type="button"
            >
                Early
            </button>
            <span className={styles.offset} title="Lyrics timing">
                {offsetMs > 0 ? '+' : ''}
                {(offsetMs / 1000).toFixed(2)}s
            </span>
            <button
                className={styles.textTool}
                onClick={() => shift(500)}
                title="Lyrics too late? Show them sooner (saved for everyone)"
                type="button"
            >
                Late
            </button>
            <button
                className={styles.textTool}
                onClick={find}
                title="Find other lyrics"
                type="button"
            >
                <Icon icon="search" /> Lyrics
            </button>
            {karaoke && (
                <KaraokeBacking key={song.id} noLyrics={noLyrics} song={song} version={version} />
            )}
        </div>
    );
};
