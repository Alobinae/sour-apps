import { isNativeApp } from '/@/renderer/features/sour/mobile/android';
import { usePlayerVolume } from '/@/renderer/store';
import { useSleepTimerStore } from '/@/renderer/store/sleep-timer.store';

// (0.17) The phone apps: the phone's own volume is the one people move (the Now Playing slider and the side
// buttons both move it), so the app's own volume stays at full. It used to start at 30, and the player squares
// it on the way to the speaker (30 -> 9%), so songs were far too quiet even with the phone at its loudest.
// Only the sleep timer's fade in its last 20 seconds still turns it down. Computers keep their own volume.
export const heldVolume = (volume: number, fading = useSleepTimerStore.getState().fading) =>
    isNativeApp() && !fading ? 100 : volume;

// the volume the player plays at (the app's own, or full on the phone apps)
export const usePlayingVolume = () => {
    const volume = usePlayerVolume();
    const fading = useSleepTimerStore((s) => s.fading);
    return heldVolume(volume, fading);
};
