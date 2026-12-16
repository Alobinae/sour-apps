import { useEffect, useRef } from 'react';

import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import { useSongUrl } from '/@/renderer/features/player/audio-player/hooks/use-stream-url';
import { setPlayerElement } from '/@/renderer/features/player/audio-player/player-elements';
import { forgetLoud, loudFallback, useLoudUrl } from '/@/renderer/features/sour/loudness/loud-copy';
import {
    inStep,
    loadedVersion,
    markUnplayable,
    ORIGINAL,
    reloadArrived,
    reloadHeading,
    reloadOrigin,
    reloadWith,
    setPick,
    setReloadHeading,
    takeReloadSeek,
    useMainMute,
    versionOffset,
    versionsOf,
} from '/@/renderer/features/sour/versions/versions';
import {
    usePlaybackSettings,
    usePlayerActions,
    usePlayerData,
    usePlayerMuted,
    usePlayerRepeat,
    usePlayerSpeed,
    usePlayerVolume,
} from '/@/renderer/store';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { toast } from '/@/shared/components/toast/toast';
import { PlayerRepeat, PlayerStatus } from '/@/shared/types/types';

// iPhone / iPad in the browser (Hermes Music's /app/, the Home Screen app): one audio element that
// changes songs, instead of the usual two that hand over to each other. iOS only lets the element
// that is already playing carry on in the background, and ties the lock screen / Control Center
// controls to it - with two, the second song stayed silent and the controls stopped answering.
// (also the iPhone app itself: the same rule applies inside it)
export const isIphoneBrowser = () =>
    (window as any).Capacitor?.getPlatform?.() === 'ios' ||
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// (0.16) iPhones play the app's other sounds (the Stage's rain, split ears) through the ringer switch:
// on silent they made no sound at all. Telling iOS this is a music player lifts that (iOS 16.4 and newer)
if (typeof navigator !== 'undefined' && isIphoneBrowser()) {
    try {
        const session = (navigator as { audioSession?: { type: string } }).audioSession;
        if (session) session.type = 'playback';
    } catch {
        // an older iPhone: nothing to set
    }
}

// how many times a song that broke off is picked up again before moving on
const RETRIES = 3;

// a version switch that is still loading: where the song carries on from once it has
interface Carry {
    ac: AbortController;
    at: number;
}
const dropCarry = (carry: { current: Carry | null }) => {
    carry.current?.ac.abort();
    carry.current = null;
    setReloadHeading(undefined, null);
};

// the queue item the store has as the current one right now (ahead of the next redraw)
const currentUid = () => usePlayerStoreBase.getState().getCurrentSong()?._uniqueId;

export function IosWebPlayer() {
    const audio = useRef<HTMLAudioElement>(null);
    const { nextSong, num, player1, player2, status } = usePlayerData();
    const song = num === 1 ? player1 : player2;
    const { mediaAutoNext, setTimestamp } = usePlayerActions();
    const { transcode } = usePlaybackSettings();
    // (0.17) Even out and Boost: Hermes Music's louder copy where that applies, else the stream as before
    const url = useLoudUrl(song, useSongUrl(song, true, transcode), true);
    // (0.16) the next song's address, ready before this one ends: iOS only lets the next song start by
    // itself (screen off, app in the background) in the very moment the last one ends
    const upcoming = nextSong && nextSong._uniqueId !== song?._uniqueId ? nextSong : undefined;
    const nextUrl = useLoudUrl(upcoming, useSongUrl(upcoming, false, transcode), false);
    const repeat = usePlayerRepeat();
    const volume = usePlayerVolume();
    const muted = usePlayerMuted();
    // Slowed and Nightcore: the speed, with the pitch moving along (unless the setting keeps it)
    const speed = usePlayerSpeed();
    const { preservePitch } = usePlaybackSettings();
    const firstLoad = useRef(true);
    // Sour Player 0.15: split ears play both versions alongside, with this one silent (see versions)
    const versionsMuted = useMainMute((s) => s.on);
    const latest = useRef({
        mediaAutoNext,
        next: { id: upcoming?.id, uid: upcoming?._uniqueId, url: nextUrl },
        repeat,
        setTimestamp,
        status,
        uid: song?._uniqueId,
    });
    latest.current = {
        mediaAutoNext,
        next: { id: upcoming?.id, uid: upcoming?._uniqueId, url: nextUrl },
        repeat,
        setTimestamp,
        status,
        uid: song?._uniqueId,
    };
    // the song the element was already given when the last one ended (its address isn't loaded twice)
    const started = useRef<null | string>(null);
    // when the app itself last paused the element or changed its song (that "pause" isn't iOS's doing)
    const ours = useRef(0);
    const retries = useRef({ n: 0, uid: '' });
    // (0.16.2) the address a new try is booked for (see recover): one that failed with no try coming gets it
    // when play is asked for
    const booked = useRef('');
    // (0.16.2) a version switch that is still loading: the moment the song carries on from once it has (it must
    // not land in a later song, and a seek of your own in the meantime moves it)
    const carry = useRef<Carry | null>(null);
    // has the address the element holds now made a sound yet? (a version that never did can't be read here; one
    // that already played and broke off is the network's doing)
    const heard = useRef(false);
    // the queue item the element was last given (a new item can bring the same address)
    const lastUid = useRef<string | undefined>(undefined);
    // (and the song whose address the element really holds: the same song again comes with the same address.
    // Noted where the address is set, not where the item is handed over: an item whose address has not arrived
    // yet is not what sounds)
    const lastSong = useRef<string | undefined>(undefined);
    // (0.17) what still waits to put the queue item at a moment once it has loaded (the last session's moment, a
    // song loaded again after it broke off, a moment asked for before the song's length was known). A new queue
    // item ends the wait: it must not land in that one. A seek of your own in the meantime moves it.
    const landing = useRef<Carry | null>(null);
    // (0.17) the queue item a seek, or a queue that brings its own moment (Group Play, the queue from the
    // server), was last asked for, and the moment: that puts the item in place, so it isn't sent back to the
    // beginning
    const placed = useRef<null | { at: number; uid: string | undefined }>(null);

    // Put the song at a moment once it can take it: when its length is known, and checked once more when it can
    // play (iOS can drop a seek asked too early)
    const land = (a: HTMLAudioElement, at: number) => {
        landing.current?.ac.abort();
        const mine = { ac: new AbortController(), at };
        landing.current = mine;
        const src = a.src;
        const signal = mine.ac.signal;
        const apply = () => {
            if (a.src === src && Math.abs(a.currentTime - mine.at) > 0.5) a.currentTime = mine.at;
        };
        a.addEventListener('loadedmetadata', apply, { once: true, signal });
        a.addEventListener(
            'canplay',
            () => {
                apply();
                if (landing.current === mine) landing.current = null;
            },
            { once: true, signal },
        );
    };

    // (0.17) The element is handed another queue item. Done in the moment that happens, wherever that is (the
    // redraw after the queue changed, "ended" taking the next song itself, the tap that starts a new list), also
    // while the item's address is still on its way: from here on what the element does belongs to this item.
    const adopt = (
        a: HTMLAudioElement,
        uid: string | undefined,
        songId: string | undefined,
        taken: boolean,
    ) => {
        if (uid === lastUid.current) return;
        // the song the element already holds (Play on an album whose first song was the one loaded, the same
        // song twice in a row): its address isn't loaded again, so it is put at its start by hand
        const sameSong = !taken && !!a.src && !!songId && songId === lastSong.current;
        forgetLoud(lastUid.current);
        lastUid.current = uid;
        // (asked for this item before the element was given it: an older mark is another item's, or an earlier
        // turn of this one)
        const mark = placed.current && placed.current.uid === uid ? placed.current : null;
        placed.current = null;
        // whatever still waited to put the last queue item at a moment was that item's
        landing.current?.ac.abort();
        landing.current = null;
        if (!sameSong) return;
        // so were a version switch still loading and a new try booked after a break
        dropCarry(carry);
        booked.current = '';
        if (a.error) {
            // it had broken off: loaded again, from the top or at the moment asked for (not where it broke off)
            ours.current = Date.now();
            a.load();
            if (mark && mark.at > 0.5) land(a, mark.at);
        } else if (mark) {
            // in place already, or about to be; a song whose length isn't known yet takes the moment once it is
            if (a.readyState === 0 && mark.at > 0.5) land(a, mark.at);
        } else if (a.currentTime > 0.5) {
            ours.current = Date.now();
            a.currentTime = 0;
        }
    };
    const adoptRef = useRef(adopt);
    adoptRef.current = adopt;

    useEffect(() => {
        setPlayerElement(1, audio.current);
        return () => setPlayerElement(1, null);
    }, []);

    // play() the way iOS wants it: refused (no tap behind it) means the app shows "paused" again, instead
    // of a pause button over silence
    const play = (a: HTMLAudioElement) => {
        // (0.16.2) an address that failed while the app was paused has no new try coming (a version asked for
        // at a moment without a connection, a song that broke off and was paused before its new try). play()
        // on it is refused without a word: the button showed "pause" over silence until the next skip. Asking
        // to play loads it again, at its place (a version switch still under way finds its own)
        if (a.error && a.src && booked.current !== a.src) {
            const at = a.currentTime;
            ours.current = Date.now();
            a.load();
            if (at > 0.5) land(a, at);
        }
        a.play().catch((e: Error) => {
            if (e?.name === 'NotAllowedError') usePlayerStoreBase.getState().mediaPause();
        });
    };
    const playRef = useRef(play);
    playRef.current = play;

    // a new song: same element, new source (keeps playing in the background)
    useEffect(() => {
        const a = audio.current;
        if (!a) return;
        const uid = latest.current.uid;
        // the element took this song itself when the last one ended
        const taken = !!uid && started.current === uid;
        adoptRef.current(a, uid, song?.id, taken);
        if (!url) return;
        started.current = null;
        lastSong.current = song?.id;
        if (!taken && a.src !== url) {
            ours.current = Date.now();
            a.src = url;
            a.load();
            heard.current = false;
            // another version of the same song: carry on from the same moment. (0.16.2) Set when the song's
            // length is known and checked once more when it can play: a seek asked too early can be dropped
            const at = takeReloadSeek(uid);
            dropCarry(carry);
            if (at !== null && at > 0.5) {
                const mine = { ac: new AbortController(), at };
                carry.current = mine;
                setReloadHeading(uid, at);
                const apply = () => {
                    if (Math.abs(a.currentTime - mine.at) > 1) a.currentTime = mine.at;
                };
                const signal = mine.ac.signal;
                a.addEventListener('loadedmetadata', apply, { once: true, signal });
                a.addEventListener(
                    'canplay',
                    () => {
                        apply();
                        if (carry.current === mine) dropCarry(carry);
                    },
                    { once: true, signal },
                );
            }
            if (firstLoad.current) {
                // carry on where the last session stopped (unless another queue item is started first, or you
                // move the song yourself before it has loaded)
                const at = useTimestampStoreBase.getState().timestamp;
                if (at > 0.5) land(a, at);
            }
        }
        firstLoad.current = false;
        if (latest.current.status === PlayerStatus.PLAYING && a.paused) playRef.current(a);
        // (0.16.2) also when only the queue item changes (the same song twice in a row has the same address):
        // the "already started" mark above is then used up, and the next version switch is a real reload
    }, [url, song?._uniqueId, song?.id]);

    // (0.16) play and pause reach the element in the same moment as the tap (or the lock screen button):
    // a moment later iOS no longer counts it as the person's doing and can refuse to start the sound
    useEffect(
        () =>
            usePlayerStoreBase.subscribe(
                (s) => s.player.status,
                (next) => {
                    const a = audio.current;
                    if (!a) return;
                    if (next === PlayerStatus.PLAYING) {
                        if (a.paused && a.src) {
                            // (0.17) Play on a list whose first song is the one loaded and paused: the element
                            // is handed the new queue item right here, so it starts at 0:00 with this very
                            // tap (it used to be heard from the old place until the redraw, or until the
                            // song's address arrived). Only a start from the top resets the clock in the same
                            // step; a queue that brings its own moment is handed over after the redraw.
                            const now = usePlayerStoreBase.getState().getCurrentSong();
                            if (
                                now &&
                                now._uniqueId !== lastUid.current &&
                                // (only for the song the element holds: a list started from its third song
                                // passes through its first one inside this same tap)
                                now.id === lastSong.current &&
                                useTimestampStoreBase.getState().timestamp === 0
                            ) {
                                adoptRef.current(a, now._uniqueId, now.id, false);
                            }
                            playRef.current(a);
                        }
                    } else if (!a.paused) {
                        ours.current = Date.now();
                        a.pause();
                    }
                },
            ),
        [],
    );
    // (and after a redraw, for what the line above couldn't do yet: a song that had no address)
    useEffect(() => {
        const a = audio.current;
        if (!a) return;
        if (status === PlayerStatus.PLAYING) {
            if (a.paused && a.src) playRef.current(a);
        } else if (!a.paused) {
            ours.current = Date.now();
            a.pause();
        }
    }, [status]);

    useEffect(() => {
        const a = audio.current;
        if (!a) return undefined;
        const apply = () => {
            a.defaultPlaybackRate = speed || 1;
            a.playbackRate = speed || 1;
            const media = a as HTMLAudioElement & { webkitPreservesPitch?: boolean };
            media.preservesPitch = preservePitch;
            media.webkitPreservesPitch = preservePitch;
        };
        apply();
        // a new song starts at normal speed: set it again
        a.addEventListener('loadedmetadata', apply);
        a.addEventListener('play', apply);
        return () => {
            a.removeEventListener('loadedmetadata', apply);
            a.removeEventListener('play', apply);
        };
    }, [speed, preservePitch]);

    useEffect(() => {
        const a = audio.current;
        if (!a) return;
        a.volume = Math.max(0, Math.min(1, volume / 100)); // iOS keeps its own volume; harmless
        a.muted = muted || versionsMuted;
    }, [volume, muted, versionsMuted]);

    usePlayerEvents(
        {
            onPlayerSeekToTimestamp: ({ timestamp }) => {
                // (0.16.2) a seek of your own while a version is still loading is where it carries on
                if (carry.current) {
                    carry.current.at = timestamp;
                    setReloadHeading(latest.current.uid, timestamp);
                }
                reloadArrived();
                placed.current = { at: timestamp, uid: currentUid() };
                const a = audio.current;
                if (!a) return;
                // (0.17) something still waits to place the song once it has loaded (the last session's moment,
                // a song loaded again after a break): your seek is where it goes instead. Asked before the
                // song's length is known, the seek waits for that as well (iOS can drop one asked too early)
                if (landing.current) landing.current.at = timestamp;
                else if (!carry.current && a.src && !a.error && a.readyState === 0)
                    land(a, timestamp);
                a.currentTime = timestamp;
            },
            // (a queue that brings its own moment: the seek to it follows in a moment, see use-queue-restore.
            // One without a moment starts at the top like any new item)
            onQueueRestored: ({ position }) => {
                if (position > 0) placed.current = { at: position, uid: currentUid() };
            },
        },
        [],
    );

    // (0.17) Hermes Music's louder copy broke off (or won't load): the usual stream from the same moment, once
    // for this queue item. True when that was it.
    const fallBack = () => {
        const a = audio.current;
        if (!a) return false;
        const stream = loudFallback(lastUid.current, a.src);
        if (!stream) return false;
        // (where it was, or was still heading: a version switch back to the original, the last session's place)
        const at = carry.current?.at ?? landing.current?.at ?? a.currentTime;
        ours.current = Date.now();
        dropCarry(carry);
        a.src = stream;
        a.load();
        heard.current = false;
        if (at > 0.5) land(a, at);
        if (latest.current.status === PlayerStatus.PLAYING) playRef.current(a);
        return true;
    };

    // (0.16) a song that breaks off (the phone changed networks, the server hiccuped): picked up again from
    // the same moment a few times, then the next song - instead of silence in the middle of a playlist
    const recover = () => {
        const a = audio.current;
        const uid = latest.current.uid ?? '';
        if (!a || !a.src || latest.current.status !== PlayerStatus.PLAYING) return;
        if (retries.current.uid !== uid) retries.current = { n: 0, uid };
        // (0.16.2) a version that won't play (a file this phone can't read, one that was removed): after one
        // more try the original plays instead - it used to end in silence and a skip to the next song. Only
        // for a version that never made a sound: one that was playing and broke off (the phone changed
        // networks) is picked up again like any song
        const version = loadedVersion(uid);
        if (version !== ORIGINAL && !heard.current && navigator.onLine && retries.current.n >= 1) {
            const current = usePlayerStoreBase.getState().getPlayerData().currentSong;
            const entry = current?._uniqueId === uid ? versionsOf(current) : null;
            retries.current = { n: 0, uid: '' };
            // (Group Play and listening along would put it straight back)
            markUnplayable(uid, version);
            setPick(uid, ORIGINAL);
            // back to where the song was before this version was asked for. When that isn't known: the same
            // moment as the version got to (or was heading for - the element's clock reads 0:00 when it never
            // loaded) if the two line up, else the top
            const from = a.currentTime > 0.5 ? a.currentTime : reloadHeading(uid);
            const same =
                from !== null && inStep(entry, version)
                    ? Math.max(0, from - versionOffset(entry, version))
                    : 0;
            reloadWith(uid, ORIGINAL, reloadOrigin(uid) ?? same);
            toast.warn({
                message: "That version can't be played on this phone: playing the original",
            });
            return;
        }
        if (retries.current.n >= RETRIES) {
            retries.current = { n: 0, uid: '' };
            latest.current.mediaAutoNext();
            return;
        }
        retries.current.n++;
        const at = a.currentTime;
        // (0.16.2) the retry is for the address that broke off. When another one was put in meanwhile (a tap
        // back to the original while a version would not load), that one loads and finds its place by itself:
        // loading it again from here started it from the top
        const failed = a.src;
        booked.current = failed;
        // (0.17) the queue item the element holds: handed another one before the new try, that one's own load
        // covers it (the try used to put the old item's moment into the new one)
        const given = lastUid.current;
        const again = () => {
            if (booked.current === failed) booked.current = '';
            if (a.src !== failed || lastUid.current !== given) return;
            if (latest.current.uid !== uid || latest.current.status !== PlayerStatus.PLAYING)
                return;
            ours.current = Date.now();
            const src = a.src;
            a.src = src;
            a.load();
            // (only for this address: when this load fails too the listener stays, and the song that loads
            // next - after the last try, or a skip - must not start from here)
            if (at > 0.5) land(a, at);
            playRef.current(a);
        };
        if (navigator.onLine) window.setTimeout(again, 1200 * retries.current.n);
        else window.addEventListener('online', again, { once: true });
    };

    return (
        <audio
            id="sour-ios-player"
            onCanPlay={reloadArrived}
            onEnded={() => {
                const a = audio.current;
                if (latest.current.repeat === PlayerRepeat.ONE && a) {
                    a.currentTime = 0;
                    a.play().catch(() => undefined);
                    return;
                }
                const next = latest.current.next;
                latest.current.mediaAutoNext();
                // the next song starts right here, inside "ended": the store has moved on to it, and by the
                // time the screen would redraw (it doesn't, in a pocket) iOS has stopped listening
                const now = usePlayerStoreBase.getState().getPlayerData();
                if (
                    a &&
                    next.url &&
                    next.uid &&
                    now.status === PlayerStatus.PLAYING &&
                    now.currentSong?._uniqueId === next.uid
                ) {
                    started.current = next.uid;
                    ours.current = Date.now();
                    dropCarry(carry); // (a switch still loading belongs to the song that just ended)
                    adoptRef.current(a, next.uid, next.id, true);
                    lastSong.current = next.id;
                    a.src = next.url;
                    a.load();
                    heard.current = false;
                    playRef.current(a);
                }
            }}
            onError={() => {
                if (!fallBack()) recover();
            }}
            onPause={() => {
                // iOS paused it (a call, Siri, headphones pulled out, another app's sound): the app says so
                // too. Without this the button still showed "pause" and took two taps to play again
                const a = audio.current;
                if (!a || !a.paused || a.ended || Date.now() - ours.current < 1500) return;
                if (usePlayerStoreBase.getState().player.status === PlayerStatus.PLAYING)
                    usePlayerStoreBase.getState().mediaPause();
            }}
            onPlaying={() => {
                // ...and when iOS starts it again (the headphones' button, the call ended)
                const a = audio.current;
                retries.current = { n: 0, uid: latest.current.uid ?? '' };
                heard.current = true;
                if (!a || a.paused) return;
                if (usePlayerStoreBase.getState().player.status !== PlayerStatus.PLAYING)
                    usePlayerStoreBase.getState().mediaPlay();
            }}
            onTimeUpdate={() => {
                if (audio.current) latest.current.setTimestamp(audio.current.currentTime);
            }}
            preload="auto"
            ref={audio}
            style={{ display: 'none' }}
        />
    );
}
