// Adapted from https://github.com/NyaomiDEV/Sunamu/blob/master/src/main/lyricproviders/netease.ts
import { getJson } from './http';
import { orderSearchResults } from './shared';

import {
    InternetProviderLyricSearchResponse,
    LyricSearchQuery,
    LyricSource,
} from '/@/shared/types/domain-types';

const SEARCH_URL = 'https://music.163.com/api/search/get';
const LYRICS_URL = 'https://music.163.com/api/song/lyric';

interface NetEaseLyrics {
    lrc?: { lyric?: string };
    tlyric?: { lyric?: string };
}

interface NetEaseSearch {
    result?: {
        songs?: { artists?: { name: string }[]; id: number; name: string }[];
    };
}

export async function getLyricsBySongId(
    songId: string,
    withTranslation = false,
): Promise<null | string> {
    let data: NetEaseLyrics;
    try {
        data = await getJson<NetEaseLyrics>(LYRICS_URL, {
            params: { id: songId, kv: '-1', lv: '-1', tv: '-1' },
        });
    } catch (e) {
        console.error('NetEase lyrics request got an error!', e);
        return null;
    }
    const original = data.lrc?.lyric;
    if (!withTranslation) {
        return original || null;
    }
    return mergeLyrics(original, data.tlyric?.lyric);
}

export async function getSearchResults(
    params: LyricSearchQuery,
): Promise<InternetProviderLyricSearchResponse[] | null> {
    const query = [params.artist, params.name].join(' ').trim();
    if (!query) {
        return null;
    }
    let data: NetEaseSearch;
    try {
        data = await getJson<NetEaseSearch>(SEARCH_URL, {
            params: { limit: 5, offset: 0, s: query, type: '1' },
        });
    } catch (e) {
        console.error('NetEase search request got an error!', e);
        return null;
    }
    const songs = data.result?.songs;
    if (!songs) {
        return null;
    }
    const results: InternetProviderLyricSearchResponse[] = songs.map((song) => ({
        artist: song.artists ? song.artists.map((artist) => artist.name).join(', ') : '',
        id: String(song.id),
        isSync: null,
        name: song.name,
        source: LyricSource.NETEASE,
    }));
    return orderSearchResults({ params, results });
}

function mergeLyrics(original: string | undefined, translated: string | undefined): null | string {
    if (!original) {
        return null;
    }
    if (!translated) {
        return original;
    }
    const line = /\[(\d{2}:\d{2}\.\d{2,3})\](.*)/;
    const byTime = new Map<string, string>();
    translated.split('\n').forEach((text) => {
        const match = text.match(line);
        if (match && match[2].trim()) {
            byTime.set(match[1], match[2].trim());
        }
    });
    if (byTime.size === 0) {
        return original;
    }
    // the translation goes after the original text of the same moment
    return original
        .split('\n')
        .map((text) => {
            const match = text.match(line);
            if (match) {
                const originalText = match[2].trim();
                const translatedText = byTime.get(match[1]);
                if (translatedText && originalText) {
                    return [`[${match[1]}]${originalText}`, translatedText].join('_BREAK_');
                }
            }
            return text;
        })
        .join('\n');
}
