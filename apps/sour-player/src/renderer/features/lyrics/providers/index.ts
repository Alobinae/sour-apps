import { invoke } from '@tauri-apps/api/core';

import { getLyricsBySongId as getGenius, getSearchResults as searchGenius } from './genius';
import { getLyricsBySongId as getLrcLib, getSearchResults as searchLrcLib } from './lrclib';
import { getLyricsBySongId as getNetease, getSearchResults as searchNetease } from './netease';
import { orderSearchResults } from './shared';
import {
    getLyricsBySongId as getSimpMusic,
    getSearchResults as searchSimpMusic,
} from './simpmusic';

import {
    InternetProviderLyricResponse,
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricSearchQuery,
    LyricSource,
    Song,
} from '/@/shared/types/domain-types';

// Lyrics from the internet for the desktop app (Tauri). The Electron app does this in its main process
// (src/main/features/core/lyrics/index.ts); here the page asks the sites itself, through the shell's http.
// Which sites, in which order: Settings > Lyrics (the "lyrics" desktop setting).

type CachedLyrics = Partial<Record<LyricSource, InternetProviderLyricResponse>>;
type GetFetcher = (id: string) => Promise<null | string>;
type SearchFetcher = (
    params: LyricSearchQuery,
) => Promise<InternetProviderLyricSearchResponse[] | null>;

const setting = (property: string) => invoke<unknown>('settings_get', { property });

const SEARCH_FETCHERS: Record<LyricSource, SearchFetcher> = {
    [LyricSource.GENIUS]: searchGenius,
    [LyricSource.LRCLIB]: searchLrcLib,
    [LyricSource.NETEASE]: searchNetease,
    [LyricSource.SIMPMUSIC]: searchSimpMusic,
};

const GET_FETCHERS: Record<LyricSource, GetFetcher> = {
    [LyricSource.GENIUS]: getGenius,
    [LyricSource.LRCLIB]: getLrcLib,
    [LyricSource.NETEASE]: async (id) =>
        getNetease(id, (await setting('enableNeteaseTranslation')) === true),
    [LyricSource.SIMPMUSIC]: getSimpMusic,
};

const MAX_CACHED_ITEMS = 10;
// 0 is a perfect match, 1 the worst
const MATCH_THRESHOLD = 0.55;

const lyricCache = new Map<string, CachedLyrics>();

const chosenSources = async (): Promise<LyricSource[]> => {
    const value = await setting('lyrics').catch(() => null);
    return Array.isArray(value)
        ? value.filter((source): source is LyricSource => source in GET_FETCHERS)
        : [];
};

const searchAllSources = async (
    params: LyricSearchQuery,
): Promise<InternetProviderLyricSearchResponse[]> => {
    const sources = await chosenSources();
    const settled = await Promise.allSettled(
        sources.map((source) => SEARCH_FETCHERS[source](params)),
    );
    const all: InternetProviderLyricSearchResponse[] = [];
    settled.forEach((result, index) => {
        if (result.status === 'fulfilled' && result.value) {
            all.push(...result.value);
        } else if (result.status === 'rejected') {
            console.error(`Error searching ${sources[index]} for lyrics:`, result.reason);
        }
    });
    return all;
};

export const getRemoteLyricsBySong = async (
    song: Song,
): Promise<InternetProviderLyricResponse | null> => {
    const sources = await chosenSources();
    const key = String(song.id);
    const cached = lyricCache.get(key);
    if (cached) {
        for (const source of sources) {
            const data = cached[source];
            if (data) {
                return data;
            }
        }
    }

    const params: LyricSearchQuery = {
        album: song.album || song.name,
        artist: song.artists?.[0]?.name,
        duration: song.duration / 1000.0,
        name: song.name,
    };
    const all = await searchAllSources(params);
    if (all.length === 0) {
        return null;
    }
    const best = orderSearchResults({ params, results: all })[0];
    if (!best || (best.score ?? 1) > MATCH_THRESHOLD) {
        return null;
    }

    let found: InternetProviderLyricResponse | null = null;
    try {
        const lyrics = await GET_FETCHERS[best.source](best.id);
        if (lyrics) {
            found = {
                artist: best.artist,
                id: best.id,
                lyrics,
                name: best.name,
                source: best.source,
            };
        }
    } catch (error) {
        console.error(`Error fetching lyrics from ${best.source}:`, error);
    }

    if (found) {
        if (lyricCache.size >= MAX_CACHED_ITEMS && !cached) {
            const oldest = lyricCache.keys().next().value;
            if (oldest !== undefined) {
                lyricCache.delete(oldest);
            }
        }
        lyricCache.set(key, { ...cached, [found.source]: found });
    }
    return found;
};

export const searchRemoteLyrics = async (
    params: LyricSearchQuery,
): Promise<Record<LyricSource, InternetProviderLyricSearchResponse[]>> => {
    const results: Record<LyricSource, InternetProviderLyricSearchResponse[]> = {
        [LyricSource.GENIUS]: [],
        [LyricSource.LRCLIB]: [],
        [LyricSource.NETEASE]: [],
        [LyricSource.SIMPMUSIC]: [],
    };
    for (const item of await searchAllSources(params)) {
        results[item.source].push(item);
    }
    return results;
};

export const getRemoteLyricsByRemoteId = async (params: LyricGetQuery): Promise<null | string> => {
    const fetcher = GET_FETCHERS[params.remoteSource];
    return fetcher ? (await fetcher(params.remoteSongId)) || null : null;
};
