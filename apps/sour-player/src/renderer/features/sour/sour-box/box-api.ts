import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { useMyProfile, useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { toast } from '/@/shared/components/toast/toast';

// Sour Box (called the Discord Bot before 0.17; Sour Player 0.10.10, Hermes Music 3.11): Hermes Music runs a
// Discord bot that plays music, ambience and sound effects in a voice channel, and keeps its own D&D songs,
// playlists and sounds (apart from the music library). Admins, and the people they allow in Hermes Music >
// Config, run it from the Sour Box page. Hermes Music's addresses for it keep their old name (0.16 apps
// use them): /api/discord-bot/..., and the profile flag discordBot.
export const BOX_API = '/api/discord-bot';

export interface BotChannel {
    canJoin: boolean;
    id: string;
    members: BotMember[];
    name: string;
}

export interface BotGuild {
    channels: BotChannel[];
    id: string;
    name: string;
}

export interface BotItem {
    added: number;
    album: string;
    artist: string;
    by: string;
    duration: number;
    id: string;
    kind: BotKind;
    note: string;
    status: 'downloading' | 'failed' | 'ready';
    title: string;
}

export type BotKind = 'ambience' | 'music' | 'sfx';

export interface BotLibrary {
    items: BotItem[];
    playlists: BotPlaylist[];
}

// (0.16.1, Hermes Music 3.17.1) a song of the music library, the way the bot's search of it names it.
// (0.17) a newer Hermes Music adds its cover, album artist and an albumKey (the same for one album's songs).
export interface BotLibSong {
    album: string;
    albumArtist?: string;
    albumKey?: string;
    art?: string;
    artist: string;
    id: string;
    title: string;
}

export interface BotMember {
    avatar: string;
    bot?: boolean;
    id: string;
    name: string;
}

export interface BotPlaylist {
    by: string;
    id: string;
    items: string[];
    name: string;
}

// a song from the music library, the way Hermes Music finds its file. (0.17) with Navidrome's ids, so Sour
// Box can show Navidrome's own cover and link the album
export interface BotSourceSong {
    album: string;
    albumId?: string;
    artist: string;
    duration: number;
    imageId?: string;
    path: string;
    songId?: string;
    title: string;
}

export interface BotState {
    ambience: (BotTrack & { volume: number })[];
    configured: boolean;
    // (0.16, Hermes Music 3.17) "Hey Sour Box": the bot listens in its voice channel for spoken commands
    ears?: {
        // what it heard lately, and what it did about it
        last: { at: number; by: string; did: string; text: string; typed: boolean }[];
        // undeafened in the channel, with the recognizer running
        listening: boolean;
        note: string;
        on: boolean;
        // off | installing (the tools download the first time) | ready | failed
        state: string;
        words: number;
    };
    error: string;
    fake: boolean;
    guilds: BotGuild[];
    installing: boolean;
    invite: string;
    // (0.16.1, Hermes Music 3.17.1) a song starts: its music video's link goes into the chat of the voice channel
    links?: { note: string; on: boolean };
    music: {
        current: BotTrack | null;
        index: number;
        loop: 'all' | 'off' | 'one';
        paused: boolean;
        position: number;
        queue: BotTrack[];
        shuffle: boolean;
    };
    name: string;
    online: boolean;
    servers: number;
    sfx: BotTrack[];
    // (0.17) 1: songs carry their album and cover. Missing: a Hermes Music from before Sour Box covers
    sourBox?: number;
    voice: null | {
        channelId: string;
        channelName: string;
        guildId: string;
        guildName: string;
        members: BotMember[];
        status: string;
    };
    volumes: { ambience: number; master: number; music: number; sfx: number };
}

export interface BotTrack {
    // (0.17) the album, and the cover's address on Hermes Music (/api/discord-bot/art?id=...)
    album?: string;
    // Navidrome's album id, when the song was sent from Sour Player
    albumId?: string;
    art?: string;
    artist: string;
    duration: number;
    id: string;
    // Navidrome's picture id of the song
    imageId?: string;
    songId?: string;
    // where it's from: the music library, or the D&D library
    src?: 'dnd' | 'lib';
    title: string;
}

export const KIND_LABEL: Record<BotKind, string> = {
    ambience: 'Ambience',
    music: 'Music',
    sfx: 'Sound effects',
};

export const time = (s: number) => {
    const t = Math.max(0, Math.round(s || 0));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const sec = String(t % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

// may this person use Sour Box? (Hermes Music says so in their own profile)
export const useBoxAccess = () => {
    const base = useHermesUrl();
    const mine = useMyProfile().data;
    return !!base && !!mine?.discordBot;
};

export const UPDATE_HERMES = 'in Umbrel: App Store → Hermes Music → Update';
const OLD_HERMES = `Update Hermes Music for this (${UPDATE_HERMES})`;

// a Hermes Music that knows Sour Box's covers and albums (0.17)
export const hasCovers = (s?: BotState | null) => !!s && (s.sourBox ?? 0) >= 1;

const call = async <T>(base: string, path: string, body: Record<string, unknown>): Promise<T> => {
    const res = await fetch(`${base}${BOX_API}/${path}`, {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
        // a Hermes Music from before the thing that was asked for
        const old =
            json?.error === 'unknown action' || (res.status === 404 && json?.error === 'not found');
        throw new Error(old ? OLD_HERMES : json?.error || `Hermes Music returned ${res.status}`);
    }
    return json as T;
};

const fail = (e: unknown) => {
    toast.error({ message: (e as Error).message });
    throw e;
};

export const useSourBox = (live = true) => {
    const base = useHermesUrl();
    const me = useSourStore((s) => s.me);
    const qc = useQueryClient();
    const ready = !!base && !!me;
    const auth = me ? { key: me.key, profile: me.id } : {};
    const stateKey = ['sour-box', 'state', base];
    const libraryKey = ['sour-box', 'library', base];

    const state = useQuery({
        enabled: ready && live,
        queryFn: () => call<BotState>(base as string, 'state', auth),
        queryKey: stateKey,
        refetchInterval: 1500,
        retry: false,
    });
    const library = useQuery({
        enabled: ready && live,
        queryFn: () => call<BotLibrary>(base as string, 'library', auth),
        queryKey: libraryKey,
        refetchInterval: (q) =>
            q.state.data?.items.some((i) => i.status === 'downloading') ? 3000 : 30000,
        retry: false,
    });

    // Sour Box does something: the answer is its new state
    const act = useCallback(
        async (action: string, args: Record<string, unknown> = {}) => {
            if (!ready) return;
            try {
                const s = await call<BotState>(base as string, 'do', { ...auth, action, ...args });
                qc.setQueryData(stateKey, s);
                return s;
            } catch (e) {
                return fail(e);
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [base, me?.id, me?.key, ready],
    );

    // the D&D library changes: the answer is the whole library
    const lib = useCallback(
        async (path: string, body: Record<string, unknown>) => {
            if (!ready) return;
            try {
                const l = await call<BotLibrary & { added?: number; playlist?: string }>(
                    base as string,
                    path,
                    { ...auth, ...body },
                );
                if (Array.isArray(l.items)) qc.setQueryData(libraryKey, l);
                else qc.invalidateQueries({ queryKey: libraryKey });
                return l;
            } catch (e) {
                return fail(e);
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [base, me?.id, me?.key, ready],
    );

    // a sound file from this computer or phone
    const upload = useCallback(
        async (file: File, kind: BotKind) => {
            if (!ready || !me) return;
            const res = await fetch(`${base}${BOX_API}/upload?kind=${kind}`, {
                body: file,
                headers: {
                    'x-file-name': encodeURIComponent(file.name),
                    'x-sour-key': me.key,
                    'x-sour-profile': me.id,
                },
                method: 'POST',
            });
            const json = await res.json().catch(() => null);
            if (!res.ok) throw new Error(json?.error || `Hermes Music returned ${res.status}`);
            qc.invalidateQueries({ queryKey: libraryKey });
            return json as BotItem;
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [base, me?.id, me?.key, ready],
    );

    // (0.16) "Hey Sour Box" on or off
    const ears = useCallback(
        async (on: boolean) => {
            if (!ready) return;
            try {
                const s = await call<BotState>(base as string, 'ears', { ...auth, on });
                qc.setQueryData(stateKey, s);
                return s;
            } catch (e) {
                return fail(e);
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [base, me?.id, me?.key, ready],
    );

    // (0.16.1) the music video's link in the chat of the voice channel: on or off
    const links = useCallback(
        async (on: boolean) => {
            if (!ready) return;
            try {
                const s = await call<BotState>(base as string, 'links', { ...auth, on });
                qc.setQueryData(stateKey, s);
                return s;
            } catch (e) {
                return fail(e);
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [base, me?.id, me?.key, ready],
    );

    // (0.16.1) the music library, for Sour Box to play from where the songs are
    const search = useCallback(
        async (q: string) => {
            if (!ready) return [];
            const found = await call<{ songs: BotLibSong[] }>(base as string, 'songs', {
                ...auth,
                q,
            });
            return found.songs ?? [];
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [base, me?.id, me?.key, ready],
    );

    return {
        act,
        base,
        ears,
        error: state.error as Error | null,
        lib,
        library: library.data,
        links,
        search,
        state: state.data,
        upload,
    };
};

export type SourBox = ReturnType<typeof useSourBox>;
