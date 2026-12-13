import { useEffect, useState } from 'react';
import { create } from 'zustand';

import {
    gainFor,
    hermesDown,
    isLibrarySong,
    levelSettings,
    mayLearn,
    noteHermesDown,
    totalDb,
    useLoudness,
    wantLoudness,
    whenKnown,
} from '/@/renderer/features/sour/loudness/loudness';
import { hermesBase } from '/@/renderer/features/sour/podcasts/podcast-id';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { QueueSong } from '/@/shared/types/domain-types';

// Sour Player 0.17: Even out and Boost on iPhones. iOS gives the app no way to make a song louder (no Web Audio:
// it stops on the lock screen, and the element's volume is ignored), so Hermes Music makes a louder copy
// (/api/loud/<id>?db=<dB>) and the iPhone plays that instead of the music server's stream:
// - only for library songs streamed from the music server (never a song saved on the phone, a version, a podcast,
//   or a stream the data saver or the transcode setting made smaller)
// - only when Hermes says it's ready (200); "being made" (202) plays the usual stream now, and the copy is used
//   the next time the song starts. A song never switches to the copy half way through
// - the next song's copy is asked for while this one plays, so it's usually ready in time
// - a copy that breaks while playing: the usual stream from the same moment, once (see ios-web-player)

type Probe = 'making' | 'none' | 'ready';
// how long an answer counts
const KEEP: Record<Probe, number> = {
    making: 8 * 1000,
    none: 2 * 60 * 1000,
    ready: 10 * 60 * 1000,
};
// how long a song that's about to start waits for its loudness and copy before it plays the usual stream
const WAIT_MS = 1200;
// the next song's copy being made: asked again this often while it's next
const MAKING_AGAIN_MS = 15 * 1000;

const probes = new Map<string, { at: number; state: Probe }>();
const probing = new Map<string, Promise<Probe>>();

// (redraws the players when a copy's answer arrives or a song is decided)
const useLoudCopies = create<{ n: number }>(() => ({ n: 0 }));
const bump = () => useLoudCopies.setState((s) => ({ n: s.n + 1 }));

export const isLoudUrl = (src?: string) => !!src && src.includes('/api/loud/');

const cachedProbe = (url: string): Probe | undefined => {
    const hit = probes.get(url);
    return hit && Date.now() - hit.at < KEEP[hit.state] ? hit.state : undefined;
};

// is the copy ready? Asked with a plain request whose answer is cut off as soon as its status is in (nothing of
// the song itself is downloaded here)
const probe = (url: string): Promise<Probe> => {
    const hit = cachedProbe(url);
    if (hit) return Promise.resolve(hit);
    const running = probing.get(url);
    if (running) return running;
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), 8000);
    const asked = fetch(url, { cache: 'no-store', signal: ac.signal })
        .then((res): Probe => {
            if (res.status === 200 || res.status === 206) return 'ready';
            return res.status === 202 ? 'making' : 'none';
        })
        .catch((): Probe => {
            noteHermesDown();
            return 'none';
        })
        .then((state) => {
            window.clearTimeout(timer);
            ac.abort();
            probes.set(url, { at: Date.now(), state });
            probing.delete(url);
            if (probes.size > 300) probes.delete(probes.keys().next().value as string);
            bump();
            return state;
        });
    probing.set(url, asked);
    return asked;
};

// the music server's own stream of a library song (not a saved copy, a version, or a smaller transcoded stream)
const serverStream = (song: QueueSong, url: string) =>
    url.includes('/rest/') && url.includes(song.id) && !url.includes('maxBitRate=');

// could this stream be swapped for a louder copy at all (a library song's server stream, a Hermes with copies)?
const copyable = (song: null | QueueSong | undefined, url: string | undefined): song is QueueSong =>
    !!url &&
    isLibrarySong(song) &&
    serverStream(song, url) &&
    !!hermesBase() &&
    useLoudness.getState().supported !== false;

// the louder copy's address for a song, when one would play (the raise rounded to half a dB, at least 1 dB)
const copyFor = (song: null | QueueSong | undefined, url: string | undefined) => {
    if (!url || !copyable(song, url)) return null;
    const base = hermesBase();
    const { boost, evenOut } = levelSettings();
    const db = Math.round(totalDb(gainFor(song.id), evenOut, boost) * 2) / 2;
    if (db < 1) return null;
    // (a song whose audio was swapped carries its mark along, so an older copy isn't used)
    const sv = /[?&](sv=\d+)/.exec(url)?.[1];
    return `${base}/api/loud/${encodeURIComponent(song.id)}?db=${db}${sv ? `&${sv}` : ''}`;
};

interface Given {
    stream: string;
    url: string;
}
// per queue item: the address the element was given (or will be). A song keeps it to its end
const decided = new Map<string, Given>();
// per queue item: what was offered while it was next (the element can take that one by itself as the last ends)
const offered = new Map<string, Given>();
// per queue item: since when it waits for its loudness / copy
const waiting = new Map<string, number>();

const remember = <T>(map: Map<string, T>, uid: string, entry: T) => {
    map.set(uid, entry);
    if (map.size > 200) map.delete(map.keys().next().value as string);
};

// What a queue item plays (see useLoudUrl): `wait` while its loudness or its copy's answer is still on the way
const pick = (
    song: null | QueueSong | undefined,
    stream: string | undefined,
    current: boolean,
): { target: null | string; url: string | undefined; wait: 'copy' | 'loudness' | null } => {
    const uid = song?._uniqueId;
    if (!uid || !stream) return { target: null, url: stream, wait: null };
    const was = decided.get(uid);
    if (current && was && was.stream === stream) return { target: null, url: was.url, wait: null };
    const given = offered.get(uid);
    if (current && given && given.stream === stream) {
        // (what the element may have taken by itself as the last song ended)
        remember(decided, uid, given);
        return { target: null, url: given.url, wait: null };
    }
    const target = copyFor(song, stream);
    // (only a stream a copy could replace waits: a version, a saved song, a podcast play at once)
    const learning = copyable(song, stream) && levelSettings().evenOut && mayLearn(song);
    const state = target ? cachedProbe(target) : undefined;
    const since = waiting.get(uid) ?? Date.now();
    const late = Date.now() - since >= WAIT_MS || hermesDown();
    const wait = learning && !late ? 'loudness' : target && !state && !late ? 'copy' : null;
    const url = target && state === 'ready' ? target : stream;
    if (!current) {
        remember(offered, uid, { stream, url });
        return { target, url, wait: null };
    }
    if (wait) {
        if (!waiting.has(uid)) remember(waiting, uid, since);
        return { target, url: undefined, wait };
    }
    waiting.delete(uid);
    remember(decided, uid, { stream, url });
    return { target, url, wait: null };
};

// how long the queue item may still wait
const waitLeft = (uid: string) =>
    Math.max(0, WAIT_MS - (Date.now() - (waiting.get(uid) ?? Date.now())));

// The address to play: the louder copy where it applies, else the usual stream (unchanged). `current`: the song
// the element plays now (decided once, may wait a moment); otherwise the next song (offered, never waits).
export const useLoudUrl = (
    song: null | QueueSong | undefined,
    stream: string | undefined,
    current: boolean,
): string | undefined => {
    // (read from the maps above on every redraw: the React Compiler must not keep an older answer)
    'use no memo';
    useLoudCopies((s) => s.n);
    useLoudness((s) => s.n);
    useLoudness((s) => s.supported);
    useSettingsStore((s) => s.playback.evenOut);
    useSettingsStore((s) => s.playback.boostDb);
    const [, redraw] = useState(0);
    const uid = song?._uniqueId;
    const { target, url, wait } = pick(song, stream, current);

    // the song about to start: its loudness, then whether its copy is ready, then play (never longer than WAIT_MS)
    useEffect(() => {
        if (!current || !uid || !wait || !song) return undefined;
        let gone = false;
        const left = waitLeft(uid);
        const timer = window.setTimeout(() => !gone && redraw((n) => n + 1), left + 10);
        if (wait === 'loudness') {
            wantLoudness([song]);
            whenKnown(song.id, left).then(() => !gone && redraw((n) => n + 1));
        } else if (target) {
            probe(target).then(() => !gone && redraw((n) => n + 1));
        }
        return () => {
            gone = true;
            window.clearTimeout(timer);
        };
    }, [current, uid, wait, target, song]);

    // the next song: its copy asked for now (Hermes starts making it), and again while it's still being made
    useEffect(() => {
        if (current || !target) return undefined;
        const want = target;
        let timer = 0;
        let gone = false;
        const ask = () => {
            probe(want).then((state) => {
                if (state === 'making' && !gone) timer = window.setTimeout(ask, MAKING_AGAIN_MS);
            });
        };
        ask();
        return () => {
            gone = true;
            window.clearTimeout(timer);
        };
    }, [current, target]);

    return url;
};

// The louder copy broke while playing: the queue item plays the usual stream from now on (and the copy isn't
// offered again for a while). Gives that stream's address, or null when the item wasn't playing a copy.
export const loudFallback = (uid: string | undefined, src: string): null | string => {
    if (!uid || !isLoudUrl(src)) return null;
    // (the next song the element took by itself may not be marked as decided yet)
    const was = decided.get(uid) ?? offered.get(uid);
    if (!was || !isLoudUrl(was.url)) return null;
    probes.set(was.url, { at: Date.now(), state: 'none' });
    remember(decided, uid, { stream: was.stream, url: was.stream });
    offered.delete(uid);
    bump();
    return was.stream;
};
