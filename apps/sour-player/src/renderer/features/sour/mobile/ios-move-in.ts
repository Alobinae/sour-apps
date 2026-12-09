import { DEVICE_KEY, vault } from '/@/renderer/auth/vault';
import { sourMedia } from '/@/renderer/features/sour/mobile/android';
import { useAuthStore } from '/@/renderer/store/auth.store';

// Moving in from an iPhone app before 0.17 (once, ios-welcome.tsx). Its pages ran from Hermes Music's /app/,
// so its settings, login, queue and background pictures sit in that address's page storage. SourMedia.swift's
// legacyData reads them out (localStorage, and the two IndexedDB stores the app uses); this page takes them
// over when it has no login of its own, then starts again with them.
//
// The saved offline songs don't move: they sit in that address's browser cache. The list of them is emptied,
// and what was picked for offline (playlists, albums, songs, favourites) downloads again on Wi-Fi.

interface LegacyPage {
    // "<database>/<store>" -> key -> value, pictures as { __sourBlob, type, name } (like 0.16.3's desktop
    // handoff, features/sour/updates/handoff.ts on that branch)
    indexed: Record<string, unknown>;
    items: Record<string, unknown>;
    origin: string;
}

const PHONE_KEY = 'sour-phone';

const signedIn = (items: Record<string, unknown>) => {
    try {
        const auth = JSON.parse(String(items.store_authentication ?? ''));
        return !!auth?.state?.currentServer?.credential;
    } catch {
        return false;
    }
};

const parseObject = (text: unknown): null | Record<string, unknown> => {
    if (typeof text !== 'string' || !text) return null;
    try {
        const value = JSON.parse(text);
        return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch {
        return null;
    }
};

// the phone settings without the list of saved songs (their copies stayed with the old app)
const withoutSavedSongs = (raw: string) => {
    try {
        const parsed = JSON.parse(raw);
        if (parsed?.state && typeof parsed.state === 'object') {
            parsed.state.offline = {};
            return JSON.stringify(parsed);
        }
    } catch {
        // not the usual shape: taken as it is
    }
    return raw;
};

const fromBase64 = (text: string) => {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
};

// the tagged values ({ __sourBlob, type, name }, { __sourBytes }, { __sourDate }) back into what they were
const unpack = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(unpack);
    if (!value || typeof value !== 'object') return value;
    const tagged = value as Record<string, unknown>;
    if (typeof tagged.__sourBlob === 'string') {
        const bytes = fromBase64(tagged.__sourBlob);
        const type = typeof tagged.type === 'string' ? tagged.type : '';
        return typeof tagged.name === 'string'
            ? new File([bytes], tagged.name, { type })
            : new Blob([bytes], { type });
    }
    if (typeof tagged.__sourBytes === 'string') return fromBase64(tagged.__sourBytes);
    if (typeof tagged.__sourDate === 'string') return new Date(tagged.__sourDate);
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(tagged)) out[key] = unpack(inner);
    return out;
};

// version 1 with one store of out-of-line keys: how the app makes both of its databases (idb-keyval's
// keyval-store and features/sour/utils/idb.ts), so its own code opens them as usual afterwards
const openStore = (db: string, store: string) =>
    new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(db, 1);
        req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });

// the old app's records win: this app has only just started (no login, nothing played yet)
const writeStore = async (db: string, store: string, records: Record<string, unknown>) => {
    const conn = await openStore(db, store);
    let written = 0;
    try {
        if (!conn.objectStoreNames.contains(store)) return 0;
        await new Promise<void>((resolve, reject) => {
            const tx = conn.transaction(store, 'readwrite');
            const os = tx.objectStore(store);
            for (const [key, packed] of Object.entries(records)) {
                try {
                    const req = os.put(unpack(packed), key);
                    req.onsuccess = () => {
                        written += 1;
                    };
                    req.onerror = (event) => {
                        // that one record stays behind; the rest still go
                        event.preventDefault();
                        event.stopPropagation();
                    };
                } catch {
                    // a value IndexedDB can't keep
                }
            }
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error ?? new Error('aborted'));
        });
        return written;
    } finally {
        conn.close();
    }
};

const putIndexed = async (indexed: Record<string, unknown>) => {
    let written = 0;
    for (const [name, records] of Object.entries(indexed)) {
        const cut = name.lastIndexOf('/');
        if (cut <= 0 || !records || typeof records !== 'object') continue;
        try {
            written += await writeStore(
                name.slice(0, cut),
                name.slice(cut + 1),
                records as Record<string, unknown>,
            );
        } catch {
            // that store stays behind
        }
    }
    return written;
};

// true when something moved in (the page then starts again with it)
export const moveIn = async (): Promise<boolean> => {
    const res = await sourMedia('legacyData').catch(() => null);
    const pages: LegacyPage[] = [];
    for (const page of Array.isArray(res?.pages) ? res.pages : []) {
        const items = parseObject(page?.items);
        if (items)
            pages.push({ indexed: parseObject(page.indexed) ?? {}, items, origin: page.origin });
    }
    if (!pages.length || useAuthStore.getState().currentServer) return false;
    const page = pages.find((p) => signedIn(p.items)) ?? pages[0];
    // pictures and the queue first: the page starts again right after the settings
    let count = await putIndexed(page.indexed);
    for (const [key, value] of Object.entries(page.items)) {
        if (typeof value !== 'string') continue;
        try {
            localStorage.setItem(key, key === PHONE_KEY ? withoutSavedSongs(value) : value);
            count += 1;
        } catch {
            // storage full: the rest stays behind
        }
    }
    // this phone's name for Hermes Music stays the same (the vault's copy wins at the next start)
    const device = page.items['sour-device'];
    if (typeof device === 'string' && /^[\w-]{4,40}$/.test(device)) {
        await vault.set(DEVICE_KEY, device);
    }
    return count > 0;
};
