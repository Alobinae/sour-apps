// Sour Player 0.17: the end of the player's sound on computers and Android: Even out and Boost as one gain, then a
// limiter and a last safety clip, so a song made louder has its very loudest moments held just under full scale
// instead of crackling.

// the limiter while something is raised. A compressor adds some loudness of its own (makeup gain: in Chromium
// 0.6 x what it takes off at full scale, 0.6 x 3 x (1 - 1/20) = about 1.7 dB here) and lets the first moment of a
// hit through, so it holds at -3 dB and the trim after it takes that makeup back off
export const LIMITER = { attack: 0.002, knee: 0, ratio: 20, release: 0.12, threshold: -3 };
export const TRIM_DB = -0.6 * -LIMITER.threshold * (1 - 1 / LIMITER.ratio);
// and while nothing is: it does nothing at all (playback is exactly as without it)
export const LIMITER_OFF = { ratio: 1, threshold: 0 };
// what still gets past the limiter is clipped here (about -0.3 dBFS), only while something is raised
const CLIP_AT = Math.pow(10, -0.3 / 20);
// how quickly a new level is reached (no clicks when a song or the setting changes)
const SMOOTH = 0.05;
// the limiter lets go only once the gain is back down
const LET_GO_S = SMOOTH * 6;

export const dbToGain = (db: number) => Math.pow(10, db / 20);

// straight through below CLIP_AT, flat above it (and below -CLIP_AT)
const clipCurve = () => {
    const n = 4097;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        curve[i] = Math.max(-CLIP_AT, Math.min(CLIP_AT, x));
    }
    return curve;
};

export interface Level {
    clip: WaveShaperNode;
    gain: GainNode;
    limiter: DynamicsCompressorNode;
    // what goes on to the speakers
    output: AudioNode;
    trim: GainNode;
}

export const createLevel = (context: AudioContext): Level => {
    const gain = context.createGain();
    const limiter = context.createDynamicsCompressor();
    limiter.attack.value = LIMITER.attack;
    limiter.knee.value = LIMITER.knee;
    limiter.release.value = LIMITER.release;
    limiter.ratio.value = LIMITER_OFF.ratio;
    limiter.threshold.value = LIMITER_OFF.threshold;
    const trim = context.createGain();
    const clip = context.createWaveShaper();
    clip.oversample = '4x';
    clip.curve = null;
    gain.connect(limiter);
    limiter.connect(trim);
    trim.connect(clip);
    return { clip, gain, limiter, output: clip, trim };
};

let curve: null | ReturnType<typeof clipCurve> = null;
let letGo = 0;

export const applyLevel = (context: AudioContext, level: Level, db: number) => {
    const t = context.currentTime;
    const { clip, gain, limiter, trim } = level;
    const on = db > 0;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(dbToGain(db), t, SMOOTH);
    limiter.threshold.cancelScheduledValues(t);
    limiter.ratio.cancelScheduledValues(t);
    trim.gain.cancelScheduledValues(t);
    window.clearTimeout(letGo);
    // (the limiter and the trim always change in the same moment, so the level doesn't step)
    const at = on ? t : t + LET_GO_S;
    limiter.threshold.setValueAtTime(on ? LIMITER.threshold : LIMITER_OFF.threshold, at);
    limiter.ratio.setValueAtTime(on ? LIMITER.ratio : LIMITER_OFF.ratio, at);
    trim.gain.setValueAtTime(on ? dbToGain(TRIM_DB) : 1, at);
    if (on) {
        curve ??= clipCurve();
        if (!clip.curve) clip.curve = curve;
    } else if (clip.curve) {
        letGo = window.setTimeout(() => {
            clip.curve = null;
        }, LET_GO_S * 1000);
    }
};
