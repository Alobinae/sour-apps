import type { Song } from '/@/shared/types/domain-types';

import { useEffect } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface OfflineSong {
    path: string;
    // why it's on the phone: playlist ids, "album:<id>", "song" (saved on its own) and "fav" (a favourite)
    playlists: string[];
    size: number;
    song: Song;
}

// Sour Player for Android: the phone-only settings (Settings > Sour Player > Phone) and what's been
// saved for offline listening.
export interface PhoneSettings {
    // play when headphones or the car connect (and pause when they go, which Android always does)
    autoResume: boolean;
    // Bluetooth devices that open driving mode when they connect (the car)
    carDevices: string[];
    // stream smaller files on mobile data
    dataSaver: boolean;
    drivingAuto: boolean;
    flipToPause: boolean;
    haptics: boolean;
    // the sung lyric line on the lock screen and in the notification
    lockLyrics: boolean;
    notifyFollows: boolean;
    notifyGroups: boolean;
    notifyRequests: boolean;
    // favourites download by themselves (and leave when they stop being favourites)
    offlineFavorites: boolean;
    offlineLimitMb: number;
    offlineWifiOnly: boolean;
    shake: 'off' | 'shuffle' | 'skip';
}

interface PhoneStore {
    offline: Record<string, OfflineSong>;
    // albums kept offline (album id -> server id)
    offlineAlbums: Record<string, string>;
    // playlists the user wants kept offline (new songs in them download too)
    offlinePlaylists: Record<string, string>;
    // songs saved on their own
    offlineSongs: Record<string, { serverId: string; song: Song }>;
    set: (settings: Partial<PhoneSettings>) => void;
    settings: PhoneSettings;
}

export const DEFAULT_PHONE: PhoneSettings = {
    autoResume: true,
    carDevices: [],
    dataSaver: false,
    drivingAuto: true,
    flipToPause: false,
    haptics: false,
    lockLyrics: true,
    notifyFollows: true,
    notifyGroups: true,
    notifyRequests: true,
    offlineFavorites: false,
    offlineLimitMb: 2000,
    offlineWifiOnly: true,
    shake: 'off',
};

export const usePhoneStore = create<PhoneStore>()(
    persist(
        (set) => ({
            offline: {},
            offlineAlbums: {},
            offlinePlaylists: {},
            offlineSongs: {},
            set: (settings) => set((s) => ({ settings: { ...s.settings, ...settings } })),
            settings: DEFAULT_PHONE,
        }),
        {
            merge: (persisted, current) => {
                const p = (persisted || {}) as Partial<PhoneStore>;
                return {
                    ...current,
                    ...p,
                    settings: { ...DEFAULT_PHONE, ...(p.settings || {}) },
                };
            },
            name: 'sour-phone',
        },
    ),
);

export const usePhoneSettings = () => usePhoneStore((s) => s.settings);

// the phone's connection, refreshed every half minute while the app runs (for the data saver)
export const phoneNet = { type: 'wifi' as string };

// data saver: on mobile data, stream smaller files (128 kbps MP3) instead of the originals
export const phoneTranscode = <T extends { bitrate?: number; enabled?: boolean; format?: string }>(
    transcode: T,
): T => {
    const { dataSaver } = usePhoneStore.getState().settings;
    if (!dataSaver || phoneNet.type !== 'cellular') return transcode;
    return { ...transcode, bitrate: 128, enabled: true, format: 'mp3' };
};

// ---------- (0.17) Sail on phones: the shell's own state (not saved) ----------
interface PhoneShellState {
    // Sail's Now Playing screen is open
    nowPlaying: boolean;
    // what a page asked the top bar to call it (null: the shell names it from the address)
    title: null | string;
}

export const usePhoneShell = create<PhoneShellState>(() => ({ nowPlaying: false, title: null }));

export const setNowPlaying = (open: boolean) => usePhoneShell.setState({ nowPlaying: open });

// a page names itself in the phone's top bar while it shows (an album's or a playlist's name, say);
// usePhoneTitle(undefined) leaves the shell's own name for the page
export const usePhoneTitle = (title?: null | string) => {
    useEffect(() => {
        if (!title) return undefined;
        usePhoneShell.setState({ title });
        return () => {
            if (usePhoneShell.getState().title === title) usePhoneShell.setState({ title: null });
        };
    }, [title]);
};
