import { useEffect, useRef } from 'react';

import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { isIphoneBrowser } from '/@/renderer/features/player/audio-player/ios-web-player';
import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import { useIsRadioActive } from '/@/renderer/features/radio/hooks/use-radio-player';
import { applyLevel } from '/@/renderer/features/sour/loudness/level';
import {
    checkLoudSupport,
    gainFor,
    isLibrarySong,
    totalDb,
    useLoudness,
    wantLoudness,
} from '/@/renderer/features/sour/loudness/loudness';
import { ORIGINAL, useLoaded } from '/@/renderer/features/sour/versions/versions';
import { usePlayerSong, usePlayerStoreBase } from '/@/renderer/store/player.store';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { QueueSong } from '/@/shared/types/domain-types';
import { PlayerType } from '/@/shared/types/types';

// the song playing, the next one and a few after it (asked about together, so the next song's level is ready)
const comingUp = (): QueueSong[] => {
    const state = usePlayerStoreBase.getState();
    const { currentSong, nextSong } = state.getPlayerData();
    const items = state.getQueue().items;
    const at = currentSong ? items.findIndex((i) => i._uniqueId === currentSong._uniqueId) : -1;
    const after = at >= 0 ? items.slice(at + 1, at + 5) : [];
    return [currentSong, nextSong, ...after].filter((s): s is QueueSong => !!s);
};

// a song's loudness that arrives this long after it started isn't used until the next time it starts (the level
// never jumps in the middle of a song)
const SETTLE_MS = 5000;
// per queue item: when it started and the even-out it plays with (settled: no longer changes)
const held = new Map<string, { at: number; even: number | undefined; settled: boolean }>();

const evenWhilePlaying = (song: QueueSong) => {
    const uid = song._uniqueId;
    let hit = held.get(uid);
    if (!hit) {
        hit = { at: Date.now(), even: undefined, settled: false };
        held.set(uid, hit);
        if (held.size > 200) held.delete(held.keys().next().value as string);
    }
    if (!hit.settled) {
        // (the time first: an answer that comes later than that waits for the next start of the song)
        if (Date.now() - hit.at >= SETTLE_MS) hit.settled = true;
        else {
            hit.even = gainFor(song);
            hit.settled = hit.even !== undefined;
        }
    }
    return hit.even;
};

// Sour Player 0.17: Even out and Boost. Looks up how loud the coming songs are (all players that use them: the
// web player's level below, and the iPhone's louder copies), and sets the web player's level for the song playing.
export const LoudnessHook = () => {
    // (gainFor reads what has arrived so far: the React Compiler must not keep an older answer)
    'use no memo';
    const { webAudio } = useWebAudio();
    const web = useSettingsStore((s) => s.playback.type === PlayerType.WEB);
    const evenOut = useSettingsStore((s) => s.playback.evenOut ?? true);
    const boost = useSettingsStore((s) => s.playback.boostDb ?? 0);
    const hermes = useHermesUrl();
    const song = usePlayerSong();
    const nextUid = usePlayerStoreBase((s) => s.getPlayerData().nextSong?._uniqueId);
    const radio = useIsRadioActive();
    const uid = song?._uniqueId;
    // (an item that starts again, by repeat or Previous, takes a measurement that came while it was away)
    const lastUid = useRef(uid);
    if (uid !== lastUid.current) {
        if (uid) held.delete(uid);
        lastUid.current = uid;
    }
    // (a version of the song is louder or quieter in its own way: only the boost while one plays)
    const version = useLoaded((s) => (uid ? s.v[uid] : undefined)) ?? ORIGINAL;
    // (redraws when an answer arrives)
    useLoudness((s) => s.n);

    const level = webAudio?.level;
    // only where something plays it: the web player's level, or an iPhone's louder copies
    const used = web && (!!level || isIphoneBrowser());
    // (whether this Hermes Music measures songs at all: for the players and the settings)
    useEffect(() => {
        if (web && hermes) checkLoudSupport();
    }, [web, hermes]);
    useEffect(() => {
        if (!used || !evenOut || !hermes || radio) return;
        wantLoudness(comingUp());
    }, [used, evenOut, hermes, radio, uid, nextUid]);

    // the even-out part only for library songs in their original (not the radio, podcasts, files on this device or
    // a version), held for the whole song; the boost for all, and it follows the setting at once
    const even =
        !radio && isLibrarySong(song) && version === ORIGINAL ? evenWhilePlaying(song) : undefined;
    const db = totalDb(even, evenOut, boost);
    useEffect(() => {
        if (!webAudio || !level) return;
        try {
            applyLevel(webAudio.context, level, db);
        } catch {
            // a closed context (the player is being rebuilt): the new one gets its level in a moment
        }
    }, [db, level, webAudio]);

    return null;
};
