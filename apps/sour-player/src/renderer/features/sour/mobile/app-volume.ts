import { create } from 'zustand';

import { isAndroidApp, isNativeApp, sourMedia } from '/@/renderer/features/sour/mobile/android';
import { usePlayerStoreBase, usePlayerVolume } from '/@/renderer/store';
import { useSleepTimerStore } from '/@/renderer/store/sleep-timer.store';

// (0.17) The phone apps: the phone's own volume is the one people move (the Now Playing slider and the side
// buttons both move it), so the app's own volume stays at full. It used to start at 30, and the player squares
// it on the way to the speaker (30 -> 9%), so songs were far too quiet even with the phone at its loudest.
// Only the sleep timer's fade in its last 20 seconds still turns it down. Computers keep their own volume.
// Karaoke turns the song down by itself (the instrumental takes over): while it does, the app's volume counts
export const useVolumeFree = create<{ on: boolean }>(() => ({ on: false }));
export const heldVolume = (
    volume: number,
    fading = useSleepTimerStore.getState().fading,
    free = useVolumeFree.getState().on,
) => (isNativeApp() && !fading && !free ? 100 : volume);

// the volume the player plays at (the app's own, or full on the phone apps)
export const usePlayingVolume = () => {
    const volume = usePlayerVolume();
    const fading = useSleepTimerStore((s) => s.fading);
    const free = useVolumeFree((s) => s.on);
    return heldVolume(volume, fading, free);
};

// (0.17) Android, once: someone who had the app's volume at 30 would hear songs about 21 dB louder now that it
// plays at full, so the first start of this version lowers the phone's media volume by as much (never to nothing).
// Not on a new install (nothing to match), not on iPhones (iOS ignored the app's volume anyway).
const MATCHED = 'sour-017-phone-volume';
// (an app that ran before has its version saved: read before this start saves it, see release-notes-modal)
const ranBefore = typeof localStorage !== 'undefined' && localStorage.getItem('version') !== null;

// Android's media volume steps aren't even: roughly its standard curve, from a step to dB (step 0 is silence)
const CURVE: [number, number][] = [
    [1, -58],
    [20, -40],
    [60, -17],
    [100, 0],
];
const dbOfStep = (step: number, steps: number) => {
    const at = Math.max(1, Math.min(100, (step / steps) * 100));
    for (let i = 1; i < CURVE.length; i++) {
        const [x1, y1] = CURVE[i - 1];
        const [x2, y2] = CURVE[i];
        if (at <= x2) return y1 + ((at - x1) / (x2 - x1)) * (y2 - y1);
    }
    return 0;
};

export const matchPhoneVolumeOnce = () => {
    if (!isAndroidApp()) return;
    try {
        if (localStorage.getItem(MATCHED)) return;
        localStorage.setItem(MATCHED, '1');
    } catch {
        return;
    }
    if (!ranBefore) return;
    const match = () => {
        const v = usePlayerStoreBase.getState().player.volume;
        if (!(v >= 0 && v < 100)) return;
        sourMedia('volume')
            .then((r: { steps?: number; value?: number }) => {
                const now = Number(r?.value);
                if (!Number.isFinite(now) || now <= 0) return;
                // (the phone's own steps; an older app doesn't say, most phones have 15)
                const steps = Number(r?.steps) > 0 ? Number(r.steps) : 15;
                const at = Math.round(now * steps);
                // the app played (v/100)^2 as loud: that many dB lower, on the phone's own curve
                const want = dbOfStep(at, steps) + 40 * Math.log10(Math.max(v, 1) / 100);
                let to = 1;
                for (let s = 1; s <= at; s++) {
                    if (Math.abs(dbOfStep(s, steps) - want) < Math.abs(dbOfStep(to, steps) - want))
                        to = s;
                }
                if (to < at) return sourMedia('setVolume', { value: to / steps });
                return undefined;
            })
            .catch(() => undefined);
    };
    // (the player's saved volume is read in a moment after start)
    if (usePlayerStoreBase.getState().hydrated) return match();
    const off = usePlayerStoreBase.subscribe(
        (s) => s.hydrated,
        (hydrated) => {
            if (!hydrated) return;
            off();
            match();
        },
    );
};
