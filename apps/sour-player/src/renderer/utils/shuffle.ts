export function shuffle<T>(array: T[]): T[] {
    return shuffleInPlace(array.slice());
}

export function shuffleInPlace<T>(array: T[]): T[] {
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(cryptoRandom() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
}

const randomBuffer = new Uint32Array(1);

// Smart shuffle: random, but the same artist doesn't play twice in a row when it can be avoided
// (plain shuffling often clumps an artist's songs together)
export function spreadShuffle<T>(items: T[], artistOf: (item: T) => string): T[] {
    const pool = shuffleInPlace([...items]);
    const out: T[] = [];
    // (0.17.3) songs left per artist: when nobody else is left the search is skipped (it used to scan
    // the whole rest for every song of a one-artist tail); the picks stay exactly the same
    const left = new Map<string, number>();
    for (const x of pool) {
        const a = artistOf(x);
        left.set(a, (left.get(a) ?? 0) + 1);
    }
    const leftOf = (a: null | string) => (a === null ? 0 : (left.get(a) ?? 0));
    while (pool.length) {
        const last = out.length ? artistOf(out[out.length - 1]) : null;
        const before = out.length > 1 ? artistOf(out[out.length - 2]) : null;
        const others = pool.length - leftOf(last);
        // the first song by someone else (and, if possible, not the one before that either)
        let pick = -1;
        if (others - (before !== last ? leftOf(before) : 0) > 0) {
            pick = pool.findIndex((x) => artistOf(x) !== last && artistOf(x) !== before);
        }
        if (pick === -1 && others > 0) pick = pool.findIndex((x) => artistOf(x) !== last);
        const [picked] = pool.splice(pick === -1 ? 0 : pick, 1);
        const a = artistOf(picked);
        left.set(a, (left.get(a) ?? 0) - 1);
        out.push(picked);
    }
    return out;
}

/**
 * Returns a cryptographically secure random float in [0, 1),
 * matching the contract of Math.random().
 */
function cryptoRandom(): number {
    crypto.getRandomValues(randomBuffer);
    return randomBuffer[0] / 0x100000000;
}
