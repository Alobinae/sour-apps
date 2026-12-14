import { useEffect, useMemo, useRef, useState } from 'react';

import { ImageRequest } from '/@/shared/types/domain-types';

// Pictures already loaded, shared by every image showing the same request, so a row or card that
// scrolls back into view shows its cover at once instead of fetching and decoding it again. Map
// order is the least-recently-used order; only pictures nobody shows are dropped (and revoked).
interface CachedImage {
    bytes: number;
    isBlob: boolean;
    refs: number;
    url: string;
}

type FetchPriority = 'auto' | 'high' | 'low';

interface NativeImageState {
    displaySrc?: string;
    status: 'error' | 'idle' | 'loaded' | 'loading';
}

const MAX_CACHED_IMAGES = 400;
const MAX_CACHED_BYTES = 50 * 1024 * 1024;
const imageCache = new Map<string, CachedImage>();
let cachedBytes = 0;
let trimQueued = false;

const isOverCap = () => imageCache.size > MAX_CACHED_IMAGES || cachedBytes > MAX_CACHED_BYTES;

const trimCache = () => {
    trimQueued = false;
    for (const [signature, entry] of imageCache) {
        if (!isOverCap()) {
            break;
        }

        if (entry.refs > 0) {
            continue;
        }

        imageCache.delete(signature);
        cachedBytes -= entry.bytes;
        if (entry.isBlob) {
            URL.revokeObjectURL(entry.url);
        }
    }
};

// trim a moment later, so an image that rendered from the cache gets to take hold of it first
const queueTrim = () => {
    if (trimQueued || !isOverCap()) {
        return;
    }

    trimQueued = true;
    setTimeout(trimCache, 0);
};

const peekCached = (signature: string) => {
    const entry = imageCache.get(signature);
    if (entry) {
        // move it to the newest end
        imageCache.delete(signature);
        imageCache.set(signature, entry);
    }
    return entry;
};

const acquireCached = (signature: string) => {
    const entry = peekCached(signature);
    if (entry) {
        entry.refs += 1;
    }
    return entry;
};

const releaseCached = (signature: null | string) => {
    const entry = signature ? imageCache.get(signature) : undefined;
    if (!entry) {
        return;
    }

    entry.refs = Math.max(0, entry.refs - 1);
    queueTrim();
};

const storeCached = (signature: string, url: string, bytes: number, isBlob: boolean) => {
    const existing = acquireCached(signature);
    if (existing) {
        // another image finished the same picture first: use that one
        if (isBlob && existing.url !== url) {
            URL.revokeObjectURL(url);
        }
        return existing.url;
    }

    imageCache.set(signature, { bytes, isBlob, refs: 1, url });
    cachedBytes += bytes;
    queueTrim();
    return url;
};

const signatureOf = (request?: ImageRequest | null) =>
    request
        ? JSON.stringify({
              cacheKey: request.cacheKey,
              credentials: request.credentials,
              headers: request.headers,
              url: request.url,
          })
        : null;

interface UseNativeImageArgs {
    enabled: boolean;
    fetchPriority?: FetchPriority;
    onFetchError?: () => void;
    request?: ImageRequest | null;
}

export function useNativeImage({
    enabled,
    fetchPriority,
    onFetchError,
    request,
}: UseNativeImageArgs) {
    const abortControllerRef = useRef<AbortController | null>(null);
    // the cached picture this image holds on to (released when it changes or unmounts)
    const heldSignatureRef = useRef<null | string>(null);
    const onFetchErrorRef = useRef(onFetchError);
    const [state, setState] = useState<NativeImageState>(() => {
        const signature = signatureOf(request);
        const cached = signature ? peekCached(signature) : undefined;
        return cached ? { displaySrc: cached.url, status: 'loaded' } : { status: 'idle' };
    });

    const requestSignature = useMemo(() => signatureOf(request), [request]);

    onFetchErrorRef.current = onFetchError;

    useEffect(() => {
        const abortCurrentRequest = () => {
            abortControllerRef.current?.abort();
            abortControllerRef.current = null;
        };

        const releaseHeld = () => {
            releaseCached(heldSignatureRef.current);
            heldSignatureRef.current = null;
        };

        if (!request || !requestSignature) {
            abortCurrentRequest();
            releaseHeld();
            setState({ status: 'idle' });
            return;
        }

        // already loaded (here or by another image): show it, no fetch
        const cached =
            heldSignatureRef.current === requestSignature
                ? imageCache.get(requestSignature)
                : undefined;
        if (cached) {
            abortCurrentRequest();
            setState({ displaySrc: cached.url, status: 'loaded' });
            return;
        }

        const shared = acquireCached(requestSignature);
        if (shared) {
            abortCurrentRequest();
            releaseHeld();
            heldSignatureRef.current = requestSignature;
            setState({ displaySrc: shared.url, status: 'loaded' });
            return;
        }

        if (!enabled) {
            abortCurrentRequest();
            setState((currentState) =>
                currentState.displaySrc
                    ? { ...currentState, status: 'loaded' }
                    : { status: 'idle' },
            );
            return;
        }

        abortCurrentRequest();
        releaseHeld();
        setState({ status: 'loading' });

        const abortController = new AbortController();
        abortControllerRef.current = abortController;

        void (async () => {
            try {
                const init = {
                    credentials: request.credentials,
                    headers: request.headers,
                    signal: abortController.signal,
                } as RequestInit & { priority?: FetchPriority };

                if (fetchPriority) {
                    init.priority = fetchPriority;
                }

                const response = await fetch(request.url, init);

                if (!response.ok) {
                    throw new Error(`Failed to load image: ${response.status}`);
                }

                const blob = await response.blob();

                if (abortController.signal.aborted) {
                    return;
                }

                const objectUrl = storeCached(
                    requestSignature,
                    URL.createObjectURL(blob),
                    blob.size,
                    true,
                );
                heldSignatureRef.current = requestSignature;
                setState({ displaySrc: objectUrl, status: 'loaded' });
            } catch (error) {
                if (abortController.signal.aborted) {
                    return;
                }

                releaseHeld();
                // a picture from a site that doesn't let apps read it (a podcast's cover, a radio
                // station's logo): the page can't fetch it, but an <img> can still show it
                if (
                    error instanceof TypeError &&
                    !request.headers &&
                    /^https?:\/\//.test(request.url)
                ) {
                    const url = storeCached(requestSignature, request.url, 0, false);
                    heldSignatureRef.current = requestSignature;
                    setState({ displaySrc: url, status: 'loaded' });
                    return;
                }
                setState({ status: 'error' });
                onFetchErrorRef.current?.();
            } finally {
                if (abortControllerRef.current === abortController) {
                    abortControllerRef.current = null;
                }
            }
        })();

        return () => {
            abortController.abort();

            if (abortControllerRef.current === abortController) {
                abortControllerRef.current = null;
            }
        };
    }, [enabled, fetchPriority, request, requestSignature]);

    useEffect(() => {
        return () => {
            abortControllerRef.current?.abort();
            releaseCached(heldSignatureRef.current);
            heldSignatureRef.current = null;
        };
    }, []);

    return {
        displaySrc: state.displaySrc,
        isError: state.status === 'error',
        isLoaded: state.status === 'loaded',
        isLoading: state.status === 'loading',
    };
}
