import Fuse, { FuseResult, IFuseOptions } from 'fuse.js';

import {
    InternetProviderLyricSearchResponse,
    LyricSearchQuery,
} from '/@/shared/types/domain-types';

// The best matches first (moved here from the Electron main process, src/main/features/core/lyrics/shared.ts)
export const orderSearchResults = (args: {
    params: LyricSearchQuery;
    results: InternetProviderLyricSearchResponse[];
}) => {
    const { params, results } = args;

    const options: IFuseOptions<InternetProviderLyricSearchResponse> = {
        fieldNormWeight: 1,
        includeScore: true,
        keys: [
            { getFn: (song) => song.name, name: 'name', weight: 2 },
            { getFn: (song) => song.artist, name: 'artist', weight: 2 },
        ],
        threshold: 0.6,
    };

    let searchResults: Array<FuseResult<InternetProviderLyricSearchResponse>>;

    if (params.artist && params.name) {
        const artistFuse = new Fuse(results, {
            includeScore: true,
            keys: [{ getFn: (song) => song.artist, name: 'artist' }],
            threshold: 0.6,
        });

        const nameFuse = new Fuse(results, {
            includeScore: true,
            keys: [{ getFn: (song) => song.name, name: 'name' }],
            threshold: 0.6,
        });

        const artistResults = artistFuse.search(params.artist);
        const nameResults = nameFuse.search(params.name);

        const artistScores = new Map(artistResults.map((r) => [r.item.id, r.score ?? 1]));
        const nameScores = new Map(nameResults.map((r) => [r.item.id, r.score ?? 1]));

        const combined = new Map<string, FuseResult<InternetProviderLyricSearchResponse>>();

        artistResults.forEach((result) => {
            const nameScore = nameScores.get(result.item.id);
            if (nameScore !== undefined) {
                combined.set(result.item.id, {
                    ...result,
                    score: Math.max(result.score ?? 1, nameScore),
                });
            }
        });

        nameResults.forEach((result) => {
            if (!combined.has(result.item.id)) {
                const artistScore = artistScores.get(result.item.id);
                if (artistScore !== undefined) {
                    combined.set(result.item.id, {
                        ...result,
                        score: Math.max(result.score ?? 1, artistScore),
                    });
                }
            }
        });

        searchResults = Array.from(combined.values());
    } else {
        searchResults = new Fuse(results, options).search({
            ...(params.artist && { artist: params.artist }),
            ...(params.name && { name: params.name }),
        });
    }

    return searchResults
        .sort((a, b) => {
            const aIsSync = a.item.isSync === true ? 1 : 0;
            const bIsSync = b.item.isSync === true ? 1 : 0;
            if (aIsSync !== bIsSync) {
                return bIsSync - aIsSync;
            }
            return (a.score || 0) - (b.score || 0);
        })
        .map((result) => ({ ...result.item, score: result.score }));
};
