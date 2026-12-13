import { useEffect } from 'react';
import { create } from 'zustand';

import {
    gainFor,
    isLibrarySong,
    levelSettings,
    noteHermesDown,
    songLogin,
    totalDb,
    useLoudness,
} from '/@/renderer/features/sour/loudness/loudness';
import { hermesBase } from '/@/renderer/features/sour/podcasts/podcast-id';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { QueueSong } from '/@/shared/types/domain-types';

// Sour Player 0.17: Even out and Boost on iPhones. iOS gives the app no way to make a song louder (no Web Audio:
// it stops on the lock screen, and the element's volume is ignored), so Hermes Music makes a louder copy
// (/api/loud/<id>?db=<dB> with the Navidrome login, like the stream) and the iPhone plays that instead of the
// music server's stream:
// - only for library songs streamed from the music server (never a song saved on the phone, a version, a podcast,
//   or a stream the data saver or the transcode setting made smaller)
// - a song that starts plays at once: the copy when one is already known to be ready (asked for while the song
//   was next), else the usual stream. A song never waits for its copy, and never switches to it half way through
// - the next song's copy is asked for while this one plays (&pre=1: after the songs people wait for), and asked
//   again while it's being made and the song is still next
// - a copy that breaks while playing: the usual stream from the same moment, once (see ios-web-player)

type Probe = 'making' | 'none' | 'ready';
// how long an answer counts
const KEEP: Record<Probe, number> = {
    making: 8 * 1000,
    none: 2 * 60 * 1000,
    ready: 10 * 60 * 1000,
};
// the next song's copy being made: asked again this often while it's next
const MAKING_AGAIN_MS = 15 * 1000;

const probes = new Map<string, { at: number; state: Probe }>();
const probing = new Map<string, Promise<Probe>>();

// (redraws the players when a copy's answer arrives)
const useLoudCopies = create<{ n: number }>(() => ({ n: 0 }));
const bump = () => useLoudCopies.setState((s) => ({ n: s.n + 1 }));

export const isLoudUrl = (src?: string) => !!src && src.includes('/api/loud/');

const cachedProbe = (url: string): Probe | undefined => {
    const hit = probes.get(url);
    return hit && Date.now() - hit.at < KEEP[hit.state] ? hit.state : undefined;
};

// is the next song's copy ready (and if not, Hermes starts making it)? Asked with a plain request whose answer is
// cut off as soon as its status is in (nothing of the song itself is downloaded here)
const probe = (url: string): Promise<Probe> => {
    const hit = cachedProbe(url);
    if (hit) return Promise.resolve(hit);
    const running = probing.get(url);
    if (running) return running;
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), 8000);
    const asked = fetch(`${url}&pre=1`, { cache: 'no-store', signal: ac.signal })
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

// the louder copy's address for a song, when one would play (the raise to half a dB, at least 1 dB). It carries
// the song's own server login, as the stream does (the element plays it like any other song)
const copyFor = (song: null | QueueSong | undefined, url: string | undefined) => {
    const base = hermesBase();
    if (!url || !base || !isLibrarySong(song) || !serverStream(song, url)) return null;
    if (useLoudness.getState().supported !== true) return null;
    const login = songLogin(song);
    if (!login) return null;
    const { boost, evenOut } = levelSettings();
    const db = totalDb(gainFor(song), evenOut, boost);
    if (db < 1) return null;
    // (a song whose audio was swapped carries its mark along, so an older copy isn't used)
    const sv = /[?&](sv=\d+)/.exec(url)?.[1];
    return `${base}/api/loud/${encodeURIComponent(song.id)}?db=${db}&${login}${sv ? `&${sv}` : ''}`;
};

interface Given {
    stream: string;
    url: string;
}
// per queue item: the address the element was given. A song keeps it to its end
const decided = new Map<string, Given>();
// per queue item: what was offered while it was next (the element can take that one by itself as the last ends)
const offered = new Map<string, Given>();

// a queue item that stopped playing decides again the next time it starts (Boost or Even out may have changed)
export const forgetLoud = (uid: string | undefined) => {
    if (!uid) return;
    decided.delete(uid);
    offered.delete(uid);
};

const remember = <T>(map: Map<string, T>, uid: string, entry: T) => {
    map.set(uid, entry);
    if (map.size > 200) map.delete(map.keys().next().value as string);
};

// What a queue item plays (see useLoudUrl), and the copy to ask about while it's next
const pick = (
    song: null | QueueSong | undefined,
    stream: string | undefined,
    current: boolean,
): { target: null | string; url: string | undefined } => {
    const uid = song?._uniqueId;
    if (!uid || !stream) return { target: null, url: stream };
    if (current) {
        const was = decided.get(uid);
        if (was && was.stream === stream) return { target: null, url: was.url };
        // (what the element may have taken by itself as the last song ended)
        const given = offered.get(uid);
        if (given && given.stream === stream) {
            remember(decided, uid, given);
            return { target: null, url: given.url };
        }
    }
    const target = copyFor(song, stream);
    const url = target && cachedProbe(target) === 'ready' ? target : stream;
    remember(current ? decided : offered, uid, { stream, url });
    return { target: current ? null : target, url };
};

// The address to play: the louder copy where it's ready, else the usual stream (unchanged). `current`: the song
// the element plays now (decided once, never waits); otherwise the next song (its copy asked for now).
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
    const { target, url } = pick(song, stream, current);

    // the next song: its copy asked for now (Hermes starts making it), and again while it's being made, for as
    // long as it's still the next song with this raise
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
