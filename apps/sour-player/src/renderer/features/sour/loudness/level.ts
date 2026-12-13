// Sour Player 0.17: the end of the player's sound on computers and Android: Even out and Boost as one gain, then a
// limiter, so a song made louder has its very loudest moments held just under full scale instead of crackling.

// the limiter while something is raised
export const LIMITER = { attack: 0.003, knee: 0, ratio: 20, release: 0.12, threshold: -1.5 };
// and while nothing is: it does nothing at all (playback is exactly as without it)
export const LIMITER_OFF = { ratio: 1, threshold: 0 };
// how quickly a new level is reached (no clicks when a song or the setting changes)
const SMOOTH = 0.05;

export const dbToGain = (db: number) => Math.pow(10, db / 20);

export const createLevel = (context: AudioContext) => {
    const gain = context.createGain();
    const limiter = context.createDynamicsCompressor();
    limiter.attack.value = LIMITER.attack;
    limiter.knee.value = LIMITER.knee;
    limiter.release.value = LIMITER.release;
    limiter.ratio.value = LIMITER_OFF.ratio;
    limiter.threshold.value = LIMITER_OFF.threshold;
    gain.connect(limiter);
    return { gain, limiter };
};

export const applyLevel = (
    context: AudioContext,
    level: { gain: GainNode; limiter: DynamicsCompressorNode },
    db: number,
) => {
    const t = context.currentTime;
    const { gain, limiter } = level;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(dbToGain(db), t, SMOOTH);
    limiter.threshold.cancelScheduledValues(t);
    limiter.ratio.cancelScheduledValues(t);
    if (db > 0) {
        limiter.threshold.setValueAtTime(LIMITER.threshold, t);
        limiter.ratio.setValueAtTime(LIMITER.ratio, t);
    } else {
        // let go only once the gain is back down
        limiter.threshold.setValueAtTime(LIMITER_OFF.threshold, t + SMOOTH * 6);
        limiter.ratio.setValueAtTime(LIMITER_OFF.ratio, t + SMOOTH * 6);
    }
};
