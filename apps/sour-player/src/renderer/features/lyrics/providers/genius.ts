// Adapted from https://github.com/NyaomiDEV/Sunamu/blob/master/src/main/lyricproviders/genius.ts
import { getJson, getText } from './http';
import { orderSearchResults } from './shared';

import {
    InternetProviderLyricSearchResponse,
    LyricSearchQuery,
    LyricSource,
} from '/@/shared/types/domain-types';

const SEARCH_URL = 'https://genius.com/api/search/song';

interface GeniusSearch {
    response?: {
        sections?: {
            hits?: { result: { artist_names: string; full_title: string; url: string } }[];
        }[];
    };
}

export async function getLyricsBySongId(url: string): Promise<null | string> {
    let html: string;
    try {
        html = await getText(url);
    } catch (e) {
        console.error('Genius lyrics request got an error!', (e as Error)?.message);
        return null;
    }
    // an inert document: nothing in it runs
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    const old = doc.querySelector('div.lyrics');
    if (old) {
        return old.textContent?.trim() || null;
    }
    const parts = Array.from(doc.querySelectorAll('div[data-lyrics-container="true"]')).map(
        (el) => {
            el.querySelectorAll('[data-exclude-from-selection="true"]').forEach((x) => x.remove());
            return el.textContent ?? '';
        },
    );
    return parts.join('\n') || null;
}

export async function getSearchResults(
    params: LyricSearchQuery,
): Promise<InternetProviderLyricSearchResponse[] | null> {
    const query = [params.artist, params.name].join(' ').trim();
    if (!query) {
        return null;
    }
    let data: GeniusSearch;
    try {
        data = await getJson<GeniusSearch>(SEARCH_URL, { params: { per_page: '5', q: query } });
    } catch (e) {
        console.error('Genius search request got an error!', (e as Error)?.message);
        return null;
    }
    const songs = data.response?.sections?.[0]?.hits?.map((hit) => hit.result);
    if (!songs) {
        return null;
    }
    const results: InternetProviderLyricSearchResponse[] = songs.map((song) => ({
        artist: song.artist_names,
        id: song.url,
        isSync: null,
        name: song.full_title,
        source: LyricSource.GENIUS,
    }));
    return orderSearchResults({ params, results });
}
