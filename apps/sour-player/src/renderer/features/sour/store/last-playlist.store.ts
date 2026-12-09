import { persist } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

// (0.17) The last playlist you played on this computer, one per music server, for Home's "Continue where you
// left off": the playlist, the song you were on and how far into it.
export interface LastPlaylist {
    artist: string;
    at: number;
    imageId: null | string;
    playlistId: string;
    // seconds into the song
    position: number;
    songId: string;
    songName: string;
}

interface LastPlaylistStore {
    byServer: Record<string, LastPlaylist>;
    forget: (serverId: string) => void;
    record: (serverId: string, entry: LastPlaylist) => void;
}

export const useLastPlaylistStore = createWithEqualityFn<LastPlaylistStore>()(
    persist(
        (set) => ({
            byServer: {},
            forget: (serverId) =>
                set((state) => {
                    const byServer = { ...state.byServer };
                    delete byServer[serverId];
                    return { byServer };
                }),
            record: (serverId, entry) =>
                set((state) => ({ byServer: { ...state.byServer, [serverId]: entry } })),
        }),
        {
            name: 'sour-last-playlist',
            partialize: (state) => ({ byServer: state.byServer }),
            version: 1,
        },
    ),
);

export const useLastPlaylist = (serverId?: null | string) =>
    useLastPlaylistStore((state) => (serverId ? state.byServer[serverId] : undefined) ?? null);
