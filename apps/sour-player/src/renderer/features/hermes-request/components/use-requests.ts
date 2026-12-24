import { type QueryClient, useQuery } from '@tanstack/react-query';

import { nothingNew } from '/@/renderer/features/hermes-request/utils/spotify-list';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { type Me, requestApi, type RequestGuess } from '/@/renderer/features/sour/api/sour-api';
import { toast } from '/@/shared/components/toast/toast';

// What Hermes Music says about the latest requests (GET /api/requests), shared by the Request music page and
// the quick request window.

export interface HermesRequest {
    artist?: string;
    ask?: RequestGuess;
    by?: string;
    // (Hermes Music for Sour Player 0.17) its cover: its own, else its first song's
    cover?: string;
    created?: number;
    // (Hermes Music 3.17.2) a playlist Spotify only showed the first 100 songs of: `listed` of `total`
    cut?: boolean;
    id: string;
    listed?: number;
    note?: string;
    pos?: number;
    profile?: string;
    // albums, artists, playlists and lists: how far along their songs are
    progress?: { done: number; failed: number; pending: number; skipped: number; total: number };
    query: string;
    // artists: how many of their albums, EPs and singles are finished
    releases?: Record<string, { done: number; failed: number; total: number }>;
    status: string;
    title?: string;
    total?: number;
    type: string;
    voters?: string[];
    votes?: number;
}

export const requestsKey = (url: null | string | undefined) => ['hermes-requests', url];

// the one fetch of the list: every part of the app that shows requests reads it under requestsKey(url)
export const fetchRequests = async (url: null | string | undefined) => {
    const res = await fetch(`${url}/api/requests`);
    if (!res.ok) throw new Error(`Hermes Music returned ${res.status}`);
    const list = await res.json().catch(() => null);
    if (!Array.isArray(list)) {
        throw new Error("That address doesn't answer like Hermes Music");
    }
    return list as HermesRequest[];
};

export const useHermesRequests = () => {
    const url = useHermesUrl();
    return useQuery({
        enabled: !!url,
        queryFn: () => fetchRequests(url),
        queryKey: requestsKey(url),
        // only while the window shows (react-query stops it when the app is hidden)
        refetchInterval: 4000,
    });
};

export const statusText = (r: HermesRequest) => {
    if (r.status === 'pending') return r.pos ? `Queued #${r.pos}` : 'Queued';
    if (r.status === 'working') {
        // (0.16.2) a list of many songs says how far it is
        const p = r.progress;
        return p && p.total > 1 ? `Downloading ${p.done + p.failed}/${p.total}` : 'Downloading';
    }
    // (0.16.2) a request that brought nothing no longer reads "Added"
    if (r.status === 'done') return nothingNew(r) ? 'Nothing new' : 'Added';
    if (r.status === 'failed') return 'Failed';
    if (r.status === 'ask') return 'Is this it?';
    if (r.status === 'approval') return 'Waiting for an admin';
    return r.status;
};

// how far along a request of many songs (or an artist's releases) is, 0..1; null for a single song
export const progressOf = (r: HermesRequest) => {
    if (r.releases) {
        let done = 0;
        let total = 0;
        for (const x of Object.values(r.releases)) {
            done += x.done + x.failed;
            total += x.total;
        }
        if (total > 0) return { done, label: `${done}/${total} releases`, share: done / total };
    }
    const p = r.progress;
    if (p && p.total > 1) {
        const done = p.done + p.failed + (p.skipped || 0);
        return { done, label: `${done}/${p.total} songs`, share: Math.min(1, done / p.total) };
    }
    return null;
};

export const postJson = async <T>(url: string, body: unknown) => {
    const res = await fetch(url, {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `Hermes Music returned ${res.status}`);
    return json as T;
};

// upvote a waiting request: the most-wanted download first
export const voteRequest = (url: string, me: Me, r: HermesRequest, qc: QueryClient) =>
    requestApi
        .vote(url, me, r.id)
        .then(() => qc.invalidateQueries({ queryKey: requestsKey(url) }))
        .catch((error: Error) => toast.error({ message: error.message }));

// /bump from Hermes Music: move a queued request to the front
export const bumpRequest = (url: string, r: HermesRequest, qc: QueryClient) => {
    if (!r.pos) return;
    postJson<{ name: string }>(`${url}/api/now`, { pos: r.pos })
        .then((res) => {
            toast.success({ message: `${res.name} is next` });
            qc.invalidateQueries({ queryKey: requestsKey(url) });
        })
        .catch((error: Error) => toast.error({ message: error.message }));
};
