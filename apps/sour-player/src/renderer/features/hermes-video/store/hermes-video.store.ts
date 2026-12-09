import { persist } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

// Address of the Hermes Music app (e.g. http://umbrel.local:3340). Hermes Music keeps the list of
// music videos found with its /video command; Feishin only asks it which video belongs to a song.
// (0.17) `urls` are all the addresses this Hermes Music answered at or told us about (home, Tailscale);
// `url` is the one in use right now (src/renderer/auth/address-picker.ts switches it). `id` is Hermes Music's
// own id (3.18+), so an address that leads to another Hermes Music is never taken for this one.
interface HermesVideoState {
    actions: {
        learn: (found: { id?: string; urls?: string[] }) => void;
        setUrl: (url: string) => void;
    };
    id: string;
    url: string;
    urls: string[];
}

const clean = (url: string) => url.trim().replace(/\/+$/, '');

const MAX_URLS = 8;

export const useHermesVideoStore = createWithEqualityFn<HermesVideoState>()(
    persist(
        (set) => ({
            actions: {
                learn: ({ id, urls }) =>
                    set((state) => {
                        const next = [
                            ...new Set(
                                [...state.urls, ...(urls ?? [])]
                                    .filter((u) => /^https?:\/\/./i.test(u))
                                    .map(clean),
                            ),
                        ].slice(0, MAX_URLS);
                        const sameUrls =
                            next.length === state.urls.length &&
                            next.every((u, i) => u === state.urls[i]);
                        if (sameUrls && (!id || id === state.id)) return state;
                        return { id: id || state.id, urls: next };
                    }),
                setUrl: (url) =>
                    set((state) => {
                        const next = clean(url);
                        if (!next) return { url: '' };
                        return {
                            url: next,
                            urls: [next, ...state.urls.filter((u) => u !== next)].slice(
                                0,
                                MAX_URLS,
                            ),
                        };
                    }),
            },
            id: '',
            // the web app Hermes Music serves at /app/ (the iPhone Home Screen app) knows its address
            url:
                typeof window !== 'undefined' && window.location.pathname.startsWith('/app/')
                    ? window.location.origin
                    : '',
            urls: [],
        }),
        {
            name: 'hermes-video',
            partialize: (state) => ({ id: state.id, url: state.url, urls: state.urls }),
        },
    ),
);

export const useHermesUrl = () => useHermesVideoStore((state) => state.url);
export const useHermesVideoActions = () => useHermesVideoStore((state) => state.actions);
