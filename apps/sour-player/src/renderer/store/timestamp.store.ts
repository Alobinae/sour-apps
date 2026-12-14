import { del, get, set } from 'idb-keyval';
import { useEffect, useState } from 'react';
import { persist, subscribeWithSelector } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

import { addPendingSave } from '/@/renderer/store/pending-saves';

const PLAYER_TIMESTAMP_POLL_INTERVAL_MS = 500;

interface TimestampState {
    setTimestamp: (timestamp: number) => void;
    timestamp: number;
}

// The saved position is only a resume hint, so it goes to disk at most every few seconds
// (the store in memory still changes on every tick). Seeks, song changes and hiding the
// app are written right away.
const TIMESTAMP_WRITE_INTERVAL_MS = 5000;
const TIMESTAMP_JUMP_SECONDS = 2;

// lastSeen is the value of the previous tick, to tell a seek from normal playing
let lastSeen: number | undefined;
let timestampWrite: {
    lastAt: number;
    pending: null | { name: string; timestamp: number };
    timer: ReturnType<typeof setTimeout> | undefined;
} = { lastAt: 0, pending: null, timer: undefined };

const writeTimestamp = (name: string, timestamp: number) => {
    if (timestampWrite.timer) clearTimeout(timestampWrite.timer);
    timestampWrite = { lastAt: Date.now(), pending: null, timer: undefined };
    return set(name, timestamp);
};

const flushTimestamp = () => {
    const pending = timestampWrite.pending;
    return pending ? writeTimestamp(pending.name, pending.timestamp) : Promise.resolve();
};

addPendingSave(flushTimestamp);

if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => void flushTimestamp().catch(() => {}));
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void flushTimestamp().catch(() => {});
    });
}

const timestampStorage = {
    getItem: async (name: string) => {
        const value = await get(name);
        if (value === undefined) {
            return null;
        }
        return { state: { timestamp: value }, version: 1 } as const;
    },
    removeItem: async (name: string) => {
        if (timestampWrite.timer) clearTimeout(timestampWrite.timer);
        timestampWrite = { ...timestampWrite, pending: null, timer: undefined };
        await del(name);
    },
    setItem: async (name: string, value: { state: { timestamp: number }; version?: number }) => {
        const timestamp = value.state.timestamp;
        const jumped =
            timestamp === 0 ||
            lastSeen === undefined ||
            Math.abs(timestamp - lastSeen) > TIMESTAMP_JUMP_SECONDS;
        lastSeen = timestamp;
        const wait = timestampWrite.lastAt + TIMESTAMP_WRITE_INTERVAL_MS - Date.now();

        if (jumped || wait <= 0) {
            await writeTimestamp(name, timestamp);
            return;
        }

        // keep the latest value and write it when the wait is over
        timestampWrite.pending = { name, timestamp };
        if (!timestampWrite.timer) timestampWrite.timer = setTimeout(flushTimestamp, wait);
    },
};

export const useTimestampStoreBase = createWithEqualityFn<TimestampState>()(
    persist(
        subscribeWithSelector((set) => ({
            setTimestamp: (timestamp: number) => {
                set({ timestamp });
            },
            timestamp: 0,
        })),
        {
            name: 'player-timestamp',
            storage: timestampStorage,
            version: 1,
        },
    ),
);

export const subscribePlayerProgress = (
    onChange: (properties: { timestamp: number }, prev: { timestamp: number }) => void,
) => {
    return useTimestampStoreBase.subscribe(
        (state) => state.timestamp,
        (timestamp, prevTimestamp) => {
            onChange({ timestamp }, { timestamp: prevTimestamp });
        },
        {
            equalityFn: (a, b) => {
                return a === b;
            },
        },
    );
};

export const usePlayerProgress = () => {
    return useTimestampStoreBase((state) => state.timestamp);
};

export const usePlayerTimestamp = () => {
    const [timestamp, setLocalTimestamp] = useState(
        () => useTimestampStoreBase.getState().timestamp,
    );

    useEffect(() => {
        const syncTimestamp = () => {
            const nextTimestamp = useTimestampStoreBase.getState().timestamp;
            setLocalTimestamp((prevTimestamp) =>
                prevTimestamp !== nextTimestamp ? nextTimestamp : prevTimestamp,
            );
            return nextTimestamp;
        };

        // The poll caps renders at 2 a second while the time moves. It stops once the time
        // stands still (paused) and starts again on the next change, so nothing ticks when idle.
        let interval: ReturnType<typeof setInterval> | undefined;
        let last = syncTimestamp();

        const poll = () => {
            const next = syncTimestamp();
            if (next === last && interval) {
                clearInterval(interval);
                interval = undefined;
            }
            last = next;
        };

        const unsubscribe = useTimestampStoreBase.subscribe(() => {
            if (interval) return;
            last = syncTimestamp();
            interval = setInterval(poll, PLAYER_TIMESTAMP_POLL_INTERVAL_MS);
        });

        return () => {
            unsubscribe();
            if (interval) clearInterval(interval);
        };
    }, []);

    return timestamp;
};

export const setTimestamp = (timestamp: number) => {
    useTimestampStoreBase.getState().setTimestamp(timestamp);
};
