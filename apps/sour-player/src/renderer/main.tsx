import type { LyricsQueryResult } from '/@/renderer/features/lyrics/api/lyrics-api';

import {
    PersistedClient,
    Persister,
    PersistQueryClientProvider,
} from '@tanstack/react-query-persist-client';
import { del, get, set } from 'idb-keyval';
import isElectron from 'is-electron';
import { createRoot } from 'react-dom/client';

import { loadLanguage } from '/@/i18n/i18n';
import { App } from '/@/renderer/app';
import { RestoreGate } from '/@/renderer/auth/restore-gate';
import { usePhoneStore } from '/@/renderer/features/sour/mobile/phone-store';
import { uiOf } from '/@/renderer/features/sour/skins/look-kind';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { queryClient } from '/@/renderer/lib/react-query';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import '/@/renderer/platform/scrolling-flag';

// (0.17.3) at most this many queries (lyrics) are saved, the newest kept. Lyrics the user changed (timing
// nudge, picked other lyrics) and lyrics of songs saved on the phone are always kept on top of that, so
// those choices and offline lyrics survive a restart
const SAVED_QUERIES = 150;
const keepNewest = (client: PersistedClient): PersistedClient => {
    const { queries } = client.clientState;
    if (queries.length <= SAVED_QUERIES) return client;
    const offline = usePhoneStore.getState().offline;
    const pinned: typeof queries = [];
    const rest: typeof queries = [];
    for (const q of queries) {
        const data = q.state.data as LyricsQueryResult | undefined;
        const query = q.queryKey[4] as undefined | { songId?: string };
        const chosen =
            data?.selectedOffsetMs != null ||
            !!data?.overrideSelection ||
            !!data?.suppressRemoteAuto;
        const saved = !!query?.songId && !!offline[query.songId];
        (chosen || saved ? pinned : rest).push(q);
    }
    if (rest.length <= SAVED_QUERIES) return client;
    const newest = rest
        .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
        .slice(0, SAVED_QUERIES);
    return {
        ...client,
        clientState: { ...client.clientState, queries: [...pinned, ...newest] },
    };
};

function createIDBPersister(idbValidKey: IDBValidKey = 'reactQuery') {
    // React Query asks to save on every cache change (each poll, each page): keep only the latest and write it
    // at most every 1.5 s, and only when the saved queries really changed
    let pending: null | PersistedClient = null;
    let timer: number | undefined;
    let lastSig = '';

    const flush = () => {
        if (timer !== undefined) window.clearTimeout(timer);
        timer = undefined;
        if (!pending) return;
        // (0.17.3) only the newest saved lyrics: the whole set is cloned into IndexedDB on the main thread
        const client = keepNewest(pending);
        pending = null;
        const sig =
            client.clientState.queries
                .map((q) => q.queryHash + ':' + q.state.dataUpdatedAt)
                .join('|') +
            '#' +
            client.clientState.mutations.length;
        if (sig === lastSig) return;
        lastSig = sig;
        set(idbValidKey, client).catch(() => {
            lastSig = '';
        });
    };

    // save straight away when the app closes or goes to the background (phones may kill it then)
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush();
    });

    return {
        persistClient: async (client: PersistedClient) => {
            pending = client;
            timer ??= window.setTimeout(flush, 1500);
        },
        removeClient: async () => {
            pending = null;
            lastSig = '';
            await del(idbValidKey);
        },
        restoreClient: async () => {
            return await get<PersistedClient>(idbValidKey);
        },
    } as Persister;
}

const indexedDbPersister = createIDBPersister('feishin');

// The iPhone app and the browser version run from Hermes Music, which swaps in each new web build.
// A page that was open across that asks for parts of the old build that are gone: load the new one
// (at most once a minute, so a part that's really missing can't loop).
window.addEventListener('vite:preloadError', (event) => {
    try {
        const last = Number(sessionStorage.getItem('sour-reloaded') || 0);
        if (Date.now() - last < 60000) return;
        sessionStorage.setItem('sour-reloaded', String(Date.now()));
    } catch {
        // no sessionStorage: reload anyway
    }
    event.preventDefault();
    window.location.reload();
});

// The desktop app behaves like an app, not a web page: the interface isn't selectable text, buttons keep the
// arrow pointer, pictures can't be dragged out (sour-desktop.css)
if (isElectron()) document.documentElement.classList.add('sour-desktop-app');

// Start fetching the Sail look (the default) now, alongside the login restore, instead of after it
// (same path as the lazy() in default-layout.tsx, so it's the same part)
if (uiOf(useSourStore.getState().look) === 'sail') {
    import('/@/renderer/features/sour/sail/sail-layout').catch(() => {});
}

const render = () =>
    createRoot(document.getElementById('root')!).render(
        <PersistQueryClientProvider
            client={queryClient}
            persistOptions={{
                buster: 'feishin',
                dehydrateOptions: {
                    shouldDehydrateQuery: (query) => {
                        const isSuccess = query.state.status === 'success';
                        const isLyricsQueryKey =
                            query.queryKey.includes('song') &&
                            query.queryKey.includes('lyrics') &&
                            query.queryKey.includes('select');

                        // only lyrics from the last 30 days: the whole set is written again on every change, and
                        // after months of listening that was megabytes each time
                        const recent = query.state.dataUpdatedAt > Date.now() - 30 * 86400000;
                        return isSuccess && isLyricsQueryKey && recent;
                    },
                },
                hydrateOptions: {
                    defaultOptions: {
                        queries: {
                            gcTime: Infinity,
                        },
                    },
                },
                maxAge: Infinity,
                persister: indexedDbPersister,
            }}
        >
            {/* (0.17) the login comes back from the vault before the app shows (auth/restore.ts) */}
            <RestoreGate>
                <App />
            </RestoreGate>
        </PersistQueryClientProvider>,
    );

// Only English is in the start-up bundle: load the saved language first so the app doesn't open in English
// (but never wait more than 3 seconds on a slow network; it switches over once it arrives)
const language = useSettingsStore.getState().general.language;
if (language && language !== 'en') {
    Promise.race([
        loadLanguage(language).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 3000)),
    ]).finally(render);
} else {
    render();
}
