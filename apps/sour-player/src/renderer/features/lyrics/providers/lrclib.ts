// Credits to https://github.com/tranxuanthang/lrcget for the API use
import { getJson } from './http';
import { orderSearchResults } from './shared';

import {
    InternetProviderLyricSearchResponse,
    LyricSearchQuery,
    LyricSource,
} from '/@/shared/types/domain-types';

const FETCH_URL = 'https://lrclib.net/api/get';
const SEARCH_URL = 'https://lrclib.net/api/search';
const TIMEOUT_MS = 5000;

interface LrcLibTrack {
    artistName: string;
    id: number;
    name: string;
    plainLyrics: null | string;
    syncedLyrics: null | string;
}

export async function getLyricsBySongId(songId: string): Promise<null | string> {
    try {
        const track = await getJson<LrcLibTrack>(`${FETCH_URL}/${songId}`, { timeout: TIMEOUT_MS });
        return track.syncedLyrics || track.plainLyrics || null;
    } catch (e) {
        console.error('LrcLib lyrics request got an error!', (e as Error)?.message);
        return null;
    }
}

export async function getSearchResults(
    params: LyricSearchQuery,
): Promise<InternetProviderLyricSearchResponse[] | null> {
    if (!params.name && !params.artist) {
        return null;
    }
    let data: LrcLibTrack[];
    try {
        data = await getJson<LrcLibTrack[]>(SEARCH_URL, {
            params: { q: [params.name, params.artist].join(' ') },
            timeout: TIMEOUT_MS,
        });
    } catch (e) {
        console.error('LrcLib search request got an error!', (e as Error)?.message);
        return null;
    }
    if (!Array.isArray(data)) {
        return null;
    }
    const results: InternetProviderLyricSearchResponse[] = data.map((song) => ({
        artist: song.artistName,
        id: String(song.id),
        isSync: !!song.syncedLyrics,
        name: song.name,
        source: LyricSource.LRCLIB,
    }));
    return orderSearchResults({ params, results });
}
