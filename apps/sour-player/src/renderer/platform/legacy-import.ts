import { invoke } from '@tauri-apps/api/core';

// The first start after the Electron app (0.16.3 to 0.17). When the old app left its handoff file
// (src-tauri/src/legacy.rs), this page opens instead of the app. It puts everything the old page stored back
// into this one, exactly as it was: every localStorage key and every IndexedDB record. Then it goes on to the
// app, which starts signed in and set up as before.
//
// Data this app already has is never overwritten. localStorage must be empty, or hold only an import of ours
// that was cut off. IndexedDB records are only added where the key is free.

interface Handoff {
    format?: string;
    indexedDB?: Record<string, unknown>;
    localStorage?: Record<string, unknown>;
}

interface Report {
    error?: string;
    failed?: number;
    indexedDB?: number;
    kept?: number;
    localStorage?: number;
    state: 'bad' | 'failed' | 'imported' | 'kept';
}

// set while an import is under way: a start that finds it finishes the job instead of taking the data for
// this app's own
const RUNNING = '__sour_legacy_import';

const fromBase64 = (text: string) => {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
};

// the old page's tagged values ({ __sourBlob, type, name }, { __sourBytes }, { __sourDate }) back into what
// they were (handoff.ts in 0.16.3)
const unpack = (value: unknown): unknown => {
    if (Array.isArray(value)) {
        return value.map(unpack);
    }
    if (!value || typeof value !== 'object') {
        return value;
    }
    const tagged = value as Record<string, unknown>;
    if (typeof tagged.__sourBlob === 'string') {
        const bytes = fromBase64(tagged.__sourBlob);
        const type = typeof tagged.type === 'string' ? tagged.type : '';
        return typeof tagged.name === 'string'
            ? new File([bytes], tagged.name, { type })
            : new Blob([bytes], { type });
    }
    if (typeof tagged.__sourBytes === 'string') {
        return fromBase64(tagged.__sourBytes);
    }
    if (typeof tagged.__sourDate === 'string') {
        return new Date(tagged.__sourDate);
    }
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(tagged)) {
        out[key] = unpack(inner);
    }
    return out;
};

// version 1 with one store of out-of-line keys: how the app makes both of its databases (idb-keyval's
// keyval-store and features/sour/utils/idb.ts), so its own code opens them as usual afterwards
const openStore = (db: string, store: string) =>
    new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(db, 1);
        req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(store)) {
                req.result.createObjectStore(store);
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });

const writeStore = async (db: string, store: string, records: Record<string, unknown>) => {
    const count = { added: 0, failed: 0, kept: 0 };
    const conn = await openStore(db, store);
    try {
        if (!conn.objectStoreNames.contains(store)) {
            count.failed = Object.keys(records).length;
            return count;
        }
        await new Promise<void>((resolve, reject) => {
            const tx = conn.transaction(store, 'readwrite');
            const os = tx.objectStore(store);
            for (const [key, packed] of Object.entries(records)) {
                let req: IDBRequest;
                try {
                    req = os.add(unpack(packed), key);
                } catch {
                    count.failed += 1;
                    continue;
                }
                req.onsuccess = () => {
                    count.added += 1;
                };
                // a key this app already has keeps its value (add never overwrites)
                req.onerror = (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    count.kept += 1;
                };
            }
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error ?? new Error('aborted'));
        });
        return count;
    } finally {
        conn.close();
    }
};

const hasOwnData = () => {
    if (localStorage.getItem(RUNNING) !== null) {
        return false;
    }
    return localStorage.length > 0;
};

const run = async (): Promise<Report> => {
    let data: Handoff;
    try {
        const raw = await invoke<ArrayBuffer>('legacy_handoff');
        data = JSON.parse(new TextDecoder().decode(raw)) as Handoff;
    } catch (error) {
        // the reason only, never a piece of the file
        return {
            error: error instanceof SyntaxError ? 'not JSON' : String(error).slice(0, 200),
            state: 'bad',
        };
    }
    // a save made while the old app closed, with no full save before it, has no format field
    const local = data?.localStorage;
    if (
        !data ||
        typeof data !== 'object' ||
        (data.format !== undefined && data.format !== 'sour-handoff') ||
        !local ||
        typeof local !== 'object'
    ) {
        return { error: 'not a handoff file', state: 'bad' };
    }
    if (hasOwnData()) {
        return { state: 'kept' };
    }
    localStorage.setItem(RUNNING, '1');

    const report: Required<Omit<Report, 'error'>> = {
        failed: 0,
        indexedDB: 0,
        kept: 0,
        localStorage: 0,
        state: 'imported',
    };
    for (const [name, records] of Object.entries(data.indexedDB ?? {})) {
        // "<database>/<store>"
        const cut = name.lastIndexOf('/');
        if (cut <= 0 || !records || typeof records !== 'object') {
            continue;
        }
        const all = records as Record<string, unknown>;
        try {
            const count = await writeStore(name.slice(0, cut), name.slice(cut + 1), all);
            report.indexedDB += count.added;
            report.kept += count.kept;
            report.failed += count.failed;
        } catch {
            report.failed += Object.keys(all).length;
        }
    }
    for (const [key, value] of Object.entries(local)) {
        if (key === RUNNING || typeof value !== 'string') {
            continue;
        }
        try {
            localStorage.setItem(key, value);
            report.localStorage += 1;
        } catch {
            report.failed += 1;
        }
    }
    localStorage.removeItem(RUNNING);
    return report;
};

const finish = async () => {
    let report: Report;
    try {
        report = await run();
    } catch (error) {
        report = { error: String(error).slice(0, 200), state: 'failed' };
    }
    await invoke('legacy_imported', { report }).catch(() => undefined);
    // the app (its usual first page; the window's own address is legacy-import.html until now)
    location.replace('index.html');
};

void finish();
