import { useEffect } from 'react';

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
    // (redraws when an answer arrives)
    useLoudness((s) => s.n);

    const level = webAudio?.level;
    // only where something plays it: the web player's level, or an iPhone's louder copies
    const used = web && (!!level || isIphoneBrowser());
    const uid = song?._uniqueId;
    // (an iPhone asks once whether this Hermes Music makes louder copies at all)
    useEffect(() => {
        if (web && hermes && isIphoneBrowser()) checkLoudSupport();
    }, [web, hermes]);
    useEffect(() => {
        if (!used || !evenOut || !hermes || radio) return;
        wantLoudness(comingUp());
    }, [used, evenOut, hermes, radio, uid, nextUid]);

    // the even-out part only for library songs (not the radio, podcasts or files on this device); the boost for all
    const even = !radio && isLibrarySong(song) ? gainFor(song.id) : undefined;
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
