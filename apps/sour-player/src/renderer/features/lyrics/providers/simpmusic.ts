import { getJson } from './http';
import { orderSearchResults } from './shared';

import {
    InternetProviderLyricSearchResponse,
    LyricSearchQuery,
    LyricSource,
} from '/@/shared/types/domain-types';

const API_URL = 'https://api-lyrics.simpmusic.org/v1';
const TIMEOUT_MS = 5000;

interface SimpMusicLyric {
    artistName: string;
    plainLyric?: string;
    songTitle: string;
    syncedLyrics?: string;
    videoId: string;
}

export async function getLyricsBySongId(songId: string): Promise<null | string> {
    try {
        const data = await getJson<{ data?: SimpMusicLyric[] }>(`${API_URL}/${songId}`, {
            timeout: TIMEOUT_MS,
        });
        const first = data.data?.[0];
        return first ? first.syncedLyrics || first.plainLyric || null : null;
    } catch (e) {
        console.error('SimpMusic lyrics request errored:', (e as Error)?.message);
        return null;
    }
}

export async function getSearchResults(
    params: LyricSearchQuery,
): Promise<InternetProviderLyricSearchResponse[] | null> {
    if (!params.name) {
        return null;
    }
    let data: { data?: SimpMusicLyric[] };
    try {
        data = await getJson<{ data?: SimpMusicLyric[] }>(`${API_URL}/search`, {
            params: { q: params.name },
            timeout: TIMEOUT_MS,
        });
    } catch (e) {
        console.error('SimpMusic search errored:', (e as Error)?.message);
        return null;
    }
    if (!data.data) {
        return null;
    }
    const results: InternetProviderLyricSearchResponse[] = data.data.map((song) => ({
        artist: song.artistName,
        id: song.videoId,
        isSync: !!song.syncedLyrics,
        name: song.songTitle,
        source: LyricSource.SIMPMUSIC,
    }));
    return orderSearchResults({ params, results });
}
