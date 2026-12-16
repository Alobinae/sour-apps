import type { QueueData, QueueSong } from '/@/shared/types/domain-types';
import type { PersistStorage, StateStorage } from 'zustand/middleware';

import { del, get, set } from 'idb-keyval';
import mergeWith from 'lodash/mergeWith';

import { addPendingSave } from '/@/renderer/store/pending-saves';
import { logger } from '/@/renderer/utils/logger';

type PlayerStorePersistedSlice = {
    player?: unknown;
    queue?: QueueData;
};

export function cleanQueueForPersistence(queue: QueueData): QueueData {
    const allQueueIds = new Set(queue.default || []);
    const songs = queue.songs || {};
    const cleanedSongs: Record<string, QueueSong> = {};

    for (const [id, song] of Object.entries(songs)) {
        if (allQueueIds.has(id)) {
            cleanedSongs[id] = song;
        }
    }

    return {
        ...queue,
        songs: cleanedSongs,
    };
}

// Migrate from v3 to v4 to handle queue migration
export async function migratePlayerStorePersist(storeName: string): Promise<void> {
    const mainRaw = await get(storeName);
    if (!mainRaw) {
        return;
    }

    let parsed: { state?: { player?: unknown; queue?: QueueData }; version?: number };
    try {
        parsed = JSON.parse(mainRaw as string);
    } catch {
        return;
    }

    const embeddedQueue = parsed.state?.queue;
    if (embeddedQueue === undefined) {
        return;
    }

    const queueKey = `${storeName}-queue`;
    const queueSeparateRaw = await get(queueKey);

    if (!queueSeparateRaw) {
        const cleaned = cleanQueueForPersistence(embeddedQueue);
        await set(queueKey, JSON.stringify(cleaned));
    }

    await set(
        storeName,
        JSON.stringify({
            state: { player: parsed.state?.player },
            version: parsed.version,
        }),
    );
}

function playerStoreQueueKey(storeName: string): string {
    return `${storeName}-queue`;
}

let lastPersistedPlayerQueueRef: QueueData | undefined;

// A changed queue order is written right away (the desktop app can quit without telling the page),
// the player part first, then the queue, as before. Song-only changes wait a moment; the pending
// write is flushed on pagehide, on hiding and by addPendingSave before the desktop app quits.
let pendingPlayerStoreWrite: null | { name: string; player: string; queue: QueueData } = null;
let pendingPlayerStoreTimer: ReturnType<typeof setTimeout> | undefined;
// (0.17.3) a change to song fields only (play count, heart, rating, details) waits this long, so the
// whole queue isn't written again at every song change; closing still writes it (see below)
const SONG_ONLY_QUEUE_WRITE_DELAY_MS = 3000;

const flushPlayerStoreWrite = async () => {
    if (pendingPlayerStoreTimer) clearTimeout(pendingPlayerStoreTimer);
    pendingPlayerStoreTimer = undefined;
    const pending = pendingPlayerStoreWrite;
    pendingPlayerStoreWrite = null;
    if (!pending) return;

    await set(pending.name, pending.player);
    if (pending.queue === lastPersistedPlayerQueueRef) return;
    const cleaned = cleanQueueForPersistence(pending.queue);
    await set(playerStoreQueueKey(pending.name), JSON.stringify(cleaned));
    lastPersistedPlayerQueueRef = pending.queue;
};

addPendingSave(flushPlayerStoreWrite);

const flushPlayerStoreWriteQuietly = () => {
    flushPlayerStoreWrite().catch((error) =>
        logger.warn('Failed to save player store', { error: String(error) }),
    );
};

if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushPlayerStoreWriteQuietly);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushPlayerStoreWriteQuietly();
    });
}

export const playerStoreStorage: PersistStorage<unknown> = {
    getItem: async (name) => {
        const mainRaw = await get(name);
        if (!mainRaw) {
            return null;
        }

        let parsed: { state?: { player?: unknown; queue?: QueueData }; version?: number };
        try {
            parsed = JSON.parse(mainRaw as string);
        } catch (error) {
            logger.warn('Failed to parse player store', { error: String(error) });
            return null;
        }

        const version = parsed.version;
        let queue: QueueData | undefined;
        const queueRaw = await get(playerStoreQueueKey(name));

        if (queueRaw) {
            try {
                queue = JSON.parse(queueRaw as string) as QueueData;
                // (0.17.3) what is on disk now, so a first song-only change can wait too
                lastPersistedPlayerQueueRef = queue;
            } catch (error) {
                logger.warn('Failed to parse player queue', { error: String(error) });
                queue = undefined;
            }
        } else if (parsed.state?.queue) {
            // Fallback to legacy format if queue is not found
            queue = parsed.state.queue;
        }

        return {
            state: {
                player: parsed.state?.player,
                queue,
            } satisfies PlayerStorePersistedSlice,
            version,
        };
    },

    removeItem: async (name) => {
        if (pendingPlayerStoreTimer) clearTimeout(pendingPlayerStoreTimer);
        pendingPlayerStoreTimer = undefined;
        pendingPlayerStoreWrite = null;
        lastPersistedPlayerQueueRef = undefined;
        await del(name);
        await del(playerStoreQueueKey(name));
    },

    setItem: async (name, value) => {
        const { state: rawState, version } = value;
        const state = rawState as PlayerStorePersistedSlice;
        const player = JSON.stringify({
            state: { player: state.player },
            version,
        });

        if (state.queue === undefined) {
            if (pendingPlayerStoreTimer) clearTimeout(pendingPlayerStoreTimer);
            pendingPlayerStoreTimer = undefined;
            pendingPlayerStoreWrite = null;
            await set(name, player);
            lastPersistedPlayerQueueRef = undefined;
            await del(playerStoreQueueKey(name));
            return;
        }

        // same queue as on disk and nothing waiting: only the small player part changes
        if (state.queue === lastPersistedPlayerQueueRef && !pendingPlayerStoreWrite) {
            await set(name, player);
            return;
        }

        // (0.17.3) same order as on disk, only song fields changed: write a bit later (re-armed by
        // each new change); the player part is still written now
        const onDisk = lastPersistedPlayerQueueRef;
        if (
            onDisk &&
            state.queue.default === onDisk.default &&
            state.queue.shuffled === onDisk.shuffled
        ) {
            const queueChanged = pendingPlayerStoreWrite?.queue !== state.queue;
            pendingPlayerStoreWrite = { name, player, queue: state.queue };
            if (queueChanged || !pendingPlayerStoreTimer) {
                if (pendingPlayerStoreTimer) clearTimeout(pendingPlayerStoreTimer);
                pendingPlayerStoreTimer = setTimeout(
                    flushPlayerStoreWriteQuietly,
                    SONG_ONLY_QUEUE_WRITE_DELAY_MS,
                );
            }
            await set(name, player);
            return;
        }

        pendingPlayerStoreWrite = { name, player, queue: state.queue };
        await flushPlayerStoreWrite();
    },
};

/**
 * A custom deep merger that will replace all 'columns' items with the persistent
 * state, instead of the default merge behavior. This is important to preserve the user's
 * order, and not lead to an inconsistent state (e.g. multiple 'Favorite' keys)
 * @param persistedState the persistent state
 * @param currentState the current state
 * @returns the a custom deep merge
 */
export const mergeOverridingColumns = <T>(persistedState: unknown, currentState: T) => {
    return mergeWith(currentState, persistedState, (_original, persistent, key) => {
        if (key === 'columns') {
            return persistent;
        }

        return undefined;
    });
};

export const idbStateStorage: StateStorage = {
    getItem: async (name: string): Promise<null | string> => {
        return (await get(name)) || null;
    },
    removeItem: async (name: string): Promise<void> => {
        await del(name);
    },
    setItem: async (name: string, value: string): Promise<void> => {
        await set(name, value);
    },
};

const settingsKeys = [
    'store_settings_autoDJ',
    'store_settings_general',
    'store_settings_lists',
    'store_settings_hotkeys',
    'store_settings_playback',
    'store_settings_lyrics',
    'store_settings_window',
    'store_settings_discord',
    'store_settings_font',
    'store_settings_css',
    'store_settings_remote',
    'store_settings_queryBuilder',
    'store_settings_tab',
];

export const splitSettingsStorage: StateStorage = {
    getItem: (name: string): null | string => {
        if (name !== 'store_settings') {
            return localStorage.getItem(name);
        }

        // Read from all split keys and merge them
        const keys = settingsKeys;

        // Check if old single key exists (for migration)
        const oldKeyRaw = localStorage.getItem('store_settings');
        if (oldKeyRaw && !localStorage.getItem('store_settings_general')) {
            // Only migrate if split keys don't exist yet
            try {
                const oldData = JSON.parse(oldKeyRaw);
                const splitData: Record<string, unknown> = {};
                const state = oldData.state || oldData;

                if (state && typeof state === 'object') {
                    splitData.general = state.general;
                    splitData.lists = state.lists;
                    splitData.hotkeys = state.hotkeys;
                    splitData.playback = state.playback;
                    splitData.lyrics = state.lyrics;
                    splitData.window = state.window;
                    splitData.discord = state.discord;
                    splitData.font = state.font;
                    splitData.css = state.css;
                    splitData.remote = state.remote;
                    splitData.queryBuilder = state.queryBuilder;
                    splitData.tab = state.tab;

                    // Save to new split keys
                    keys.forEach((key) => {
                        const keyName = key.replace('store_settings_', '');
                        if (splitData[keyName] !== undefined) {
                            localStorage.setItem(key, JSON.stringify(splitData[keyName]));
                        }
                    });

                    // Store version if it exists
                    if (oldData.version !== undefined) {
                        localStorage.setItem('store_settings_version', oldData.version.toString());
                    }
                }
            } catch (e) {
                // If parsing fails, continue with reading from split keys
                logger.warn('Failed to migrate old settings format', {
                    error: String(e),
                });
            }
        }

        // Read from all split keys
        const mergedState: Record<string, unknown> = {};
        let hasData = false;

        keys.forEach((key) => {
            const value = localStorage.getItem(key);
            if (value) {
                try {
                    const keyName = key.replace('store_settings_', '');
                    mergedState[keyName] = JSON.parse(value);
                    hasData = true;
                } catch (e) {
                    logger.warn('Failed to parse settings key', {
                        error: String(e),
                        key,
                    });
                }
            }
        });

        if (!hasData) {
            return null;
        }

        const versionKey = localStorage.getItem('store_settings_version');
        const version = versionKey ? parseInt(versionKey, 10) : 14;

        return JSON.stringify({
            state: mergedState,
            version,
        });
    },

    removeItem: (name: string): void => {
        if (name !== 'store_settings') {
            localStorage.removeItem(name);
            return;
        }

        // Remove all split keys
        const keys = settingsKeys;

        keys.forEach((key) => {
            localStorage.removeItem(key);
        });

        // Also remove old key if it exists
        localStorage.removeItem('store_settings');
    },

    setItem: (name: string, value: string): void => {
        if (name !== 'store_settings') {
            localStorage.setItem(name, value);
            return;
        }

        try {
            const data = JSON.parse(value);
            const state = data.state || data;

            const keys = settingsKeys.map((key) => ({
                key,
                value: state[key as keyof typeof state],
            }));

            keys.forEach(({ key, value: keyValue }) => {
                if (keyValue !== undefined) {
                    localStorage.setItem(key, JSON.stringify(keyValue));
                }
            });

            // Store version separately
            if (data.version !== undefined) {
                localStorage.setItem('store_settings_version', data.version.toString());
            }
        } catch (e) {
            logger.error('Failed to split settings storage', { error: String(e) });
            localStorage.setItem(name, value);
        }
    },
};
