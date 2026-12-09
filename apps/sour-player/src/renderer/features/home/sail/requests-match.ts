import { useQuery } from '@tanstack/react-query';

import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { type Song } from '/@/shared/types/domain-types';

// A request on Hermes Music (GET /api/requests: the last 50, newest first)
export interface HermesRequest {
    artist?: string;
    askedBy?: string;
    created: string;
    id: string;
    query: string;
    status: string;
    title?: string;
    type?: string;
}

// the requests, for "asked by" on Home (nothing without Hermes Music)
export const useHermesRequests = () => {
    const url = useHermesUrl();
    return (
        useQuery({
            enabled: !!url,
            queryFn: async () => {
                const res = await fetch(`${url}/api/requests`);
                if (!res.ok) return [];
                const json = (await res.json().catch(() => null)) as HermesRequest[] | null;
                return Array.isArray(json) ? json : [];
            },
            queryKey: ['sail-home-requests', url],
            retry: false,
            staleTime: 5 * 60000,
        }).data ?? []
    );
};

// lower case, no accents, no "(feat. ...)" or "[Remastered]", only letters and digits
const clean = (text?: null | string) =>
    (text || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/\s*[([][^)\]]*[)\]]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

type SongBits = Pick<Song, 'album' | 'albumArtistName' | 'artistName' | 'name'>;

// the name alone ("Sam (new release)" is a release Sam follows)
const who = (r: HermesRequest) => (r.askedBy || '').replace(/\s*\(.*\)$/, '').trim() || undefined;

// who asked for this song (a song, album or artist request that's done), if anyone
export const askedByFor = (requests: HermesRequest[], song: SongBits): string | undefined => {
    if (!requests.length) return undefined;
    const title = clean(song.name);
    const album = clean(song.album);
    const artists = [clean(song.artistName), clean(song.albumArtistName)].filter(Boolean);
    const sameArtist = (name?: string) => {
        const want = clean(name);
        return !want || artists.some((a) => a.includes(want) || want.includes(a));
    };
    for (const r of requests) {
        if (r.status !== 'done' || !r.askedBy) continue;
        const want = clean(r.title || r.query);
        if (!want) continue;
        const type = r.type || 'song';
        if (type === 'song') {
            if (want === title && sameArtist(r.artist)) return who(r);
            // a typed request ("artist - title") that was never given a title
            if (!r.title && title && want.includes(title) && artists.some((a) => want.includes(a)))
                return who(r);
        } else if (type === 'album') {
            if (album && want === album && sameArtist(r.artist)) return who(r);
        } else if (type === 'artist') {
            if (artists.includes(want)) return who(r);
        }
    }
    return undefined;
};
