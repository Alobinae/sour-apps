import type { QueueSong } from '/@/shared/types/domain-types';
import type { SetActivity } from '@xhayper/discord-rpc';

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { disable as autostartOff, enable as autostartOn } from '@tauri-apps/plugin-autostart';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { relaunch } from '@tauri-apps/plugin-process';

import { bus, fire } from './bus';
import { desktopInfo } from './desktop-info';
import { setUpdateRing, updateWaiting } from './desktop-updates';
import { toDiscordActivity } from './discord-activity';
import { setGlobalShortcuts, setMediaKeys, setQuickRequest } from './shortcuts';
import { sourVault } from './vault';

import * as lyricsProviders from '/@/renderer/features/lyrics/providers';
import { flushPendingSaves } from '/@/renderer/store/pending-saves';

// The Electron preload's window.api (src/preload), backed by the Tauri shell, so the page runs unchanged.
// What the Rust side does: src-tauri/src (media controls: media*.rs, taskbar buttons: thumbar.rs, the mpv engine:
// mpv.rs, speakers: dlna/, the tag editor: tags.rs). Parts the desktop app does not have yet (the phone remote,
// theme files) answer "nothing here" in the same shapes, so the page shows them as empty.

type Api = Window['api'];
type HermesUpdate = Parameters<Parameters<Api['utils']['hermesUpdateListener']>[0]>[0];
type Listener = (event: any, ...args: any[]) => void;

const info = desktopInfo();
const noop = () => undefined;
const nothing = async () => null;
const NOT_YET = "This part isn't in the new desktop app yet.";

const setting = (property: string) => invoke<unknown>('settings_get', { property });
const setSetting = (property: string, value: unknown) =>
    invoke('settings_set', { property, value: value === undefined ? null : value });

// one-way message from the page to the shell (the Electron app's ipcRenderer.send)
const send = (channel: string, ...args: any[]) => {
    switch (channel) {
        case 'app-restart':
            void flushPendingSaves()
                .then(() => relaunch())
                .catch(noop);
            return;
        case 'logger-set-level':
            fire('log_set_level', { level: String(args[0] ?? 'info') });
            return;
        case 'set-global-shortcuts':
            void setGlobalShortcuts(args[0] ?? {});
            return;
        case 'settings-set':
            setSetting(args[0]?.property, args[0]?.value).catch(noop);
            return;
        case 'sour-autostart':
            (args[0] ? autostartOn() : autostartOff()).catch((error) =>
                console.warn('[desktop] start with the computer', error),
            );
            return;
        case 'sour-citrus-mode':
            fire('citrus_mode_set', { on: !!args[0] });
            return;
        case 'sour-icon':
            if (typeof args[0] === 'string') {
                fire('icon_set', { data: args[0] });
            }
            return;
        case 'sour-mini':
            fire('mini_set', { on: !!args[0], widget: !!args[1]?.widget });
            return;
        case 'sour-quick-request':
            void setQuickRequest(!!args[0]);
            return;
        case 'sour-thumbar':
            // Windows: previous, play / pause and next under the taskbar thumbnail (src-tauri/src/thumbar.rs)
            if (info.platform === 'windows') {
                fire('thumbar_set', { playing: !!args[0] });
            }
            return;
        case 'sour-update-ring':
            void setUpdateRing(String(args[0]));
            return;
        case 'window-close':
            // closing may end the app (exit to tray off), so waiting saves go to disk first
            void flushPendingSaves().then(() => fire('window_close'));
            return;
        case 'window-minimize':
            fire('window_minimize');
            return;
        default:
            // menus, the remote and MPRIS listen to these in the Electron app; nothing here needs them yet
            return;
    }
};

const ipc: Api['ipc'] = {
    on: (channel: string, listener: Listener) => {
        bus.on(channel, listener);
    },
    removeAllListeners: (channel: string) => bus.offAll(channel),
    removeListener: (channel: string, listener: Listener) => bus.off(channel, listener),
    send,
};

// cb(data) for each message on a channel (the preload's ipcRenderer.on(channel, (_, data) => cb(data)))
const onData =
    <T>(channel: string) =>
    (cb: (data: T) => void) => {
        bus.on(channel, (_event, data: T) => cb(data));
    };
const onEvent =
    (channel: string) =>
    (cb: (...args: any[]) => void): (() => void) =>
        bus.on(channel, cb);

const browser: Api['browser'] = {
    clearCache: async () => {
        await invoke('clear_http_cache').catch(noop);
    },
    devtools: () => fire('window_devtools'),
    // queue and position writes that are still waiting are saved before the app goes away
    // (tray Quit and the system title bar's close button still exit without them)
    exit: () => void flushPendingSaves().then(() => fire('window_close')),
    maximize: () => void getCurrentWindow().maximize().catch(noop),
    minimize: () => fire('window_minimize'),
    quit: () => void flushPendingSaves().then(() => fire('app_quit')),
    unmaximize: () => void getCurrentWindow().unmaximize().catch(noop),
};

const localSettings: Api['localSettings'] = {
    disableMediaKeys: () => void setMediaKeys(false),
    enableMediaKeys: () => void setMediaKeys(true),
    env: {
        LEGACY_AUTHENTICATION: false,
        REMOTE_URL: '',
        SERVER_LOCK: false,
        SERVER_NAME: '',
        SERVER_TYPE: null,
        SERVER_URL: 'http://',
        START_MAXIMIZED: info.maximized,
    },
    fontError: (cb) => {
        bus.on('custom-font-error', (_event, file: string) => cb(file));
    },
    get: (property: string) => setting(property) as Promise<any>,
    openFileSelector: async (options) => {
        const picked = await openDialog({
            defaultPath: options?.defaultPath,
            directory: false,
            filters: options?.filters?.map((f) => ({ extensions: f.extensions, name: f.name })),
            multiple: false,
            title: options?.title,
        });
        return picked ?? null;
    },
    // saved logins live in the system's password store (vault.rs), under the same key ndLogin reads
    passwordGet: (server: string) => sourVault.get(`pw:${server}`).catch(() => null),
    passwordRemove: (server: string) => void sourVault.remove(`pw:${server}`).catch(noop),
    passwordSet: (password: string, server: string) =>
        sourVault
            .set(`pw:${server}`, password)
            .then(() => true)
            .catch(() => false),
    restart: () =>
        void flushPendingSaves()
            .then(() => relaunch())
            .catch(noop),
    set: (property, value) => void setSetting(property, value).catch(noop),
    setSync: (property, value) => setSetting(property, value),
    setZoomFactor: (zoomFactor: number) =>
        void getCurrentWebview()
            .setZoom(zoomFactor / 100)
            .catch(noop),
    themeSet: (theme) => void setSetting('theme', theme).catch(noop),
    // (0.17) the sign-in vault (auth/vault.ts): the same system password store
    vaultAvailable: () => sourVault.available(),
    vaultGet: (key: string) => sourVault.get(key).catch(() => null),
    vaultRemove: (key: string) => sourVault.remove(key).catch(noop),
    vaultSet: (key: string, value: string) =>
        sourVault
            .set(key, value)
            .then(() => true)
            .catch(() => false),
};

const furigana = () => import('/@/lyrics-conversion-api');

const lyrics: Api['lyrics'] = {
    convertFurigana: async (text) => (await furigana()).convertFurigana(text),
    convertFuriganaFragment: async (text) => (await furigana()).convertFuriganaFragment(text),
    convertRomaji: async (text) => (await furigana()).convertRomaji(text),
    convertRomajiTokens: async (text) => (await furigana()).convertRomajiTokens(text),
    getRemoteLyricsByRemoteId: (query) =>
        lyricsProviders.getRemoteLyricsByRemoteId(
            query as unknown as Parameters<typeof lyricsProviders.getRemoteLyricsByRemoteId>[0],
        ),
    getRemoteLyricsBySong: (song) => lyricsProviders.getRemoteLyricsBySong(song),
    parseLyricsTextTokens: async (text) => (await furigana()).parseLyricsTextTokens(text),
    searchRemoteLyrics:
        lyricsProviders.searchRemoteLyrics as unknown as Api['lyrics']['searchRemoteLyrics'],
};

const discordRpc: Api['discordRpc'] = {
    clearActivity: () => fire('discord_clear_activity'),
    initialize: (clientId: string) =>
        invoke<boolean>('discord_initialize', { clientId }).catch(() => false),
    isConnected: () => invoke<boolean>('discord_is_connected').catch(() => false),
    quit: () => fire('discord_quit'),
    setActivity: (activity: SetActivity) =>
        fire('discord_set_activity', { activity: toDiscordActivity(activity) }),
};

const hermesUpdateListener = (cb: (update: HermesUpdate | null) => void) => {
    let stop: (() => void) | null = null;
    let gone = false;
    listen<HermesUpdate>('hermes-update', ({ payload }) => cb(payload))
        .then((unlisten) => {
            if (gone) {
                unlisten();
            } else {
                stop = unlisten;
            }
        })
        .catch(noop);
    return () => {
        gone = true;
        stop?.();
    };
};

const exportDiagnostics: Api['utils']['exportDiagnostics'] = async (payload) => {
    const path = await saveDialog({
        defaultPath: `${info.appName.toLowerCase().replace(/\s+/g, '-')}-diagnostics.json`,
        filters: [{ extensions: ['json'], name: 'JSON' }],
    });
    if (!path) {
        return { canceled: true };
    }
    const content = JSON.stringify(
        {
            app: { identifier: info.identifier, name: info.appName, version: info.version },
            createdAt: new Date().toISOString(),
            platform: info.platform,
            userAgent: navigator.userAgent,
            ...payload,
        },
        null,
        2,
    );
    await invoke('save_text_file', { content, path });
    return { canceled: false, path };
};

// the tag editor's answers (src-tauri/src/tags.rs gives the Electron app's shapes)
type TagAnswer<K extends 'readLocalImage' | 'readSongMetadataBatch' | 'writeSongTagsBatch'> =
    Awaited<ReturnType<Api['utils'][K]>>;

// a new cover picture goes over as base64 (a Uint8Array would arrive as a long list of numbers)
const tagArtwork = (op: Parameters<Api['utils']['writeSongTagsBatch']>[3]) => {
    if (op?.type !== 'set') {
        return op;
    }
    let binary = '';
    for (let i = 0; i < op.bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...op.bytes.subarray(i, i + 0x8000));
    }
    return { data: btoa(binary), mimeType: op.mimeType, type: 'set' as const };
};

const utils: Api['utils'] = {
    cancelReadSongMetadata: () => fire('tags_cancel_read'),
    checkForUpdates: async () => ({ updateAvailable: false }),
    customCssUpdatedListener: (cb) =>
        bus.on('custom-css-updated', (_event, data: Parameters<typeof cb>[0]) => cb(data)),
    disableAutoUpdates: () => undefined as string | undefined,
    download: (url: string) => fire('download_url', { url }),
    exportDiagnostics,
    forceGarbageCollection: () => false,
    getCustomCss: () => invoke('custom_css_get'),
    hermesUpdateInstall: () => void flushPendingSaves().then(() => fire('update_install')),
    hermesUpdateListener,
    hermesUpdateState: () => invoke<HermesUpdate | null>('update_state').catch(() => null),
    hermesUpdateWaiting: async () => updateWaiting(),
    isLinux: () => info.platform === 'linux',
    isMacOS: () => info.platform === 'macos',
    isWindows: () => info.platform === 'windows',
    mainMessageListener: onData('toast-from-main'),
    offBatchProgress: (cb) => bus.off('batch-progress', cb),
    onBatchProgress: (cb) => {
        bus.on('batch-progress', cb);
    },
    openApplicationDirectory: () => invoke('open_app_dir'),
    openCustomCssFolder: () => invoke<boolean>('custom_css_open_folder').catch(() => false),
    openItem: (path: string) => revealItemInDir(path),
    openLogsFolder: () => invoke('open_logs_dir'),
    playerErrorListener: onData('player-error-listener'),
    // the tag editor: src-tauri/src/tags.rs
    readLocalImage: (filePath: string) =>
        invoke<TagAnswer<'readLocalImage'>>('tags_read_image', { path: filePath }).catch(
            (error) => ({ error: String(error), success: false }),
        ),
    readSongMetadataBatch: (filePaths: string[]) =>
        invoke<TagAnswer<'readSongMetadataBatch'>>('tags_read_batch', { paths: filePaths }).catch(
            (error) => ({ artworkKind: 'none' as const, error: String(error), success: false }),
        ),
    rendererOpenCommandPalette: onData('renderer-open-command-palette'),
    rendererOpenCreatePlaylist: onData('renderer-open-create-playlist'),
    rendererOpenManageServers: onData('renderer-open-manage-servers'),
    rendererOpenReleaseNotes: onData('renderer-open-release-notes'),
    rendererOpenSettings: onData('renderer-open-settings'),
    rendererTogglePrivateMode: (cb) => {
        bus.on('renderer-toggle-private-mode', cb);
    },
    rendererToggleSidebar: onData('renderer-toggle-sidebar'),
    rendererUpdateAvailable: onData<string>('update-available'),
    saveCustomCss: (content: string) => invoke('custom_css_save', { content }),
    separator: info.platform === 'windows' ? '\\' : '/',
    setInputFocused: noop,
    startPowerSaveBlocker: (full: boolean) => invoke('power_save_start', { full }),
    stopPowerSaveBlocker: () => invoke('power_save_stop'),
    writeSongTagsBatch: (filePaths, edits, removed, artworkOp) =>
        invoke<TagAnswer<'writeSongTagsBatch'>>('tags_write_batch', {
            artwork: tagArtwork(artworkOp),
            edits,
            paths: filePaths,
            removed,
        }).catch((error) => ({ error: String(error), success: false })),
};

// the player's messages from the tray menu, the global shortcuts and the media keys
const mpvPlayerListener: Api['mpvPlayerListener'] = {
    rendererAutoNext: onData('renderer-player-auto-next'),
    rendererCurrentTime: onData('renderer-player-current-time'),
    rendererError: onData('renderer-player-error'),
    rendererMpvReconnect: onData('renderer-mpv-reconnect'),
    rendererNext: onData('renderer-player-next'),
    rendererNextAlbum: onData('renderer-player-next-album'),
    rendererPause: onData('renderer-player-pause'),
    rendererPlay: onData('renderer-player-play'),
    rendererPlayerFallback: onData('renderer-player-fallback'),
    rendererPlayPause: onData('renderer-player-play-pause'),
    rendererPrevious: onData('renderer-player-previous'),
    rendererPreviousAlbum: onData('renderer-player-previous-album'),
    rendererQuit: onData('renderer-player-quit'),
    rendererSkipBackward: onData('renderer-player-skip-backward'),
    rendererSkipForward: onData('renderer-player-skip-forward'),
    rendererStop: onData('renderer-player-stop'),
    rendererToggleRepeat: onData('renderer-player-toggle-repeat'),
    rendererToggleShuffle: onData('renderer-player-toggle-shuffle'),
    rendererTrackEnded: onData('renderer-player-track-ended'),
    rendererVolumeDown: onData('renderer-player-volume-down'),
    rendererVolumeMute: onData('renderer-player-volume-mute'),
    rendererVolumeUp: onData('renderer-player-volume-up'),
};

// The mpv engine (src-tauri/src/mpv.rs): mpv runs beside the app, driven over its control pipe. Calls go one at
// a time, in order, as they did through Electron's ipc. Without mpv the page says so and plays through the
// browser engine instead.
type MpvStartData = {
    binaryPath?: string;
    extraParameters?: string[];
    properties?: Record<string, any>;
};
type MpvStarted = { error?: null | string; missing: boolean; ok: boolean; path?: null | string };

let mpvTurn: Promise<unknown> = Promise.resolve();
// counts queued jobs, so a waiting volume change can tell whether it is still the last one
let mpvTurnCount = 0;
const mpvInTurn = <T>(job: () => Promise<T>): Promise<T> => {
    mpvTurnCount++;
    const run = mpvTurn.then(job);
    mpvTurn = run.catch(noop);
    return run;
};
const mpvCommand = (...args: unknown[]) => invoke<unknown>('mpv_command', { args });
// mpv not running (yet, or any more) is not news: the engine starts it again when it needs it
const mpvQuietly = (what: string) => (error: unknown) =>
    console.debug(`[desktop] mpv ${what}`, error);
let mpvVolumeWaiting: null | { turn: number; value: number } = null;
const mpvSend = (...args: unknown[]) => {
    mpvInTurn(() => mpvCommand(...args)).catch(mpvQuietly(String(args[0])));
};
const mpvToast = async (kind: 'error' | 'success' | 'warn', message: string) => {
    const { toast } = await import('/@/shared/components/toast/toast');
    toast[kind]({ id: 'sour-mpv', message });
};

// no mpv: play through the browser engine (the setting, so it stays so after a restart)
const mpvToBrowserEngine = async () => {
    const [{ useSettingsStore }, { PlayerType }] = await Promise.all([
        import('/@/renderer/store/settings.store'),
        import('/@/shared/types/types'),
    ]);
    useSettingsStore.getState().actions.setSettings({ playback: { type: PlayerType.WEB } });
    await setSetting('playbackType', PlayerType.WEB);
};

const mpvStart = (data: MpvStartData | undefined, restart: boolean) =>
    mpvInTurn(async () => {
        let started: MpvStarted;
        try {
            started = await invoke<MpvStarted>('mpv_start', {
                binaryPath: data?.binaryPath || null,
                extraParameters: data?.extraParameters ?? [],
                properties: data?.properties ?? {},
            });
        } catch (error) {
            started = { error: String(error), missing: false, ok: false };
        }
        bus.emit('renderer-player-fallback', !started.ok);
        if (started.ok) {
            if (restart) {
                void mpvToast('success', 'mpv restarted.');
            }
            return;
        }
        if (started.missing) {
            const where = started.path
                ? `Sour Player couldn't find mpv at ${started.path}`
                : "mpv isn't installed";
            void mpvToast(
                'warn',
                `${where}, so it's playing with its built-in player. Install mpv, then pick MPV again in Settings > Playback.`,
            );
            await mpvToBrowserEngine().catch(mpvQuietly('fallback'));
            return;
        }
        void mpvToast('error', `mpv didn't start: ${started.error ?? 'no reason given'}`);
    });

// node-mpv's play(): after the queue ran out mpv is idle, so it starts again from the top
const mpvPlayNow = async () => {
    const idle = await mpvCommand('get_property', 'idle-active').catch(() => false);
    if (idle === true) {
        const count = await mpvCommand('get_property', 'playlist-count').catch(() => 0);
        if (typeof count === 'number' && count > 0) {
            await mpvCommand('set_property', 'playlist-pos', 0);
        }
    }
    await mpvCommand('set_property', 'pause', false);
};

const mpvLoad = async (url: string, mode: 'append' | 'replace') => {
    try {
        await mpvCommand('loadfile', url, mode);
    } catch (error) {
        void mpvToast('error', `mpv couldn't load the song: ${String(error)}`);
        throw error;
    }
};

let mpvMetadata: unknown = null;

// radio: "Artist - Title" in one field, or the two apart (as the Electron app read mpv's metadata)
const SEPARATOR = /^(.*?)\s*[-–—]\s*(.+)$/;
const toStreamMetadata = (metadata: unknown) => {
    if (!metadata || typeof metadata !== 'object') {
        return null;
    }
    const m = metadata as Record<string, unknown>;
    const text = (...keys: string[]) => {
        for (const key of keys) {
            const value = m[key];
            if (typeof value === 'string' && value) {
                return value;
            }
        }
        return null;
    };
    let artist = text('artist', 'ARTIST', 'icy-artist');
    let title = text('title', 'TITLE');
    const combined = text('icy-title', 'StreamTitle', 'stream-title');
    if (!title && !artist) {
        const match = combined?.match(SEPARATOR);
        if (match) {
            artist = match[1].trim() || null;
            title = match[2].trim() || null;
        } else {
            title = combined;
        }
    } else if (!title) {
        title = combined;
    } else if (!artist && combined && combined !== title) {
        const match = combined.match(SEPARATOR);
        if (match && match[2].trim() === title) {
            artist = match[1].trim() || null;
        }
    }
    return { artist, title };
};

const mpvPlayer: Api['mpvPlayer'] = {
    // the queue keeps the playing song first: it went, the next one moves up
    autoNext: (url?: string) => {
        mpvInTurn(async () => {
            await mpvCommand('playlist-remove', 0).catch(() =>
                mpvCommand('set_property', 'pause', true).catch(noop),
            );
            if (url) {
                await mpvLoad(url, 'append');
            }
        }).catch(mpvQuietly('next song'));
    },
    cleanup: () =>
        mpvInTurn(async () => {
            await mpvCommand('stop').catch(noop);
            await mpvCommand('playlist-clear').catch(noop);
        }),
    currentTime: noop,
    getAudioDevices: async () => {
        const list = await mpvInTurn(() => mpvCommand('get_property', 'audio-device-list')).catch(
            () => null,
        );
        if (!Array.isArray(list)) {
            return [];
        }
        return list.map((device: { description?: string; name?: string }) => {
            const name = device.name || device.description || 'Unknown Device';
            const description = device.description || '';
            return { label: description ? `${name} (${description})` : name, value: name };
        });
    },
    // from mpv's own messages, so no wait behind the queue
    getCurrentTime: () =>
        invoke<null | number>('mpv_time')
            .then((time) => time ?? undefined)
            .catch(() => undefined),
    getMetadata: async () => mpvMetadata as Awaited<ReturnType<Api['mpvPlayer']['getMetadata']>>,
    getStreamMetadata: () =>
        mpvInTurn(() => mpvCommand('get_property', 'metadata'))
            .then(toStreamMetadata)
            .catch(() => null),
    initialize: (data) => mpvStart(data, false),
    isRunning: () => invoke<boolean>('mpv_running').catch(() => false),
    mute: (mute: boolean) => mpvSend('set_property', 'mute', !!mute),
    next: () => mpvSend('playlist-next', 'weak'),
    pause: () => mpvSend('set_property', 'pause', true),
    play: () => {
        mpvInTurn(mpvPlayNow).catch(mpvQuietly('play'));
    },
    previous: () => mpvSend('playlist-prev', 'weak'),
    quit: () => {
        mpvInTurn(() => invoke('mpv_quit')).catch(mpvQuietly('quit'));
    },
    restart: (data) => mpvStart(data, true),
    seek: (seconds: number) => mpvSend('seek', Number(seconds) || 0, 'relative+exact'),
    seekTo: (seconds: number) =>
        mpvSend('seek', Math.max(0, Number(seconds) || 0), 'absolute+exact'),
    setProperties: (data: Record<string, any>) => {
        for (const [name, value] of Object.entries(data ?? {})) {
            if (value !== undefined && value !== null) {
                mpvSend('set_property', name, value);
            }
        }
    },
    // the song to play now and the one after it; pause: true loads it paused (its start-up moves stay quiet)
    setQueue: (current?: string, next?: string, pause?: boolean) => {
        mpvInTurn(async () => {
            if (!current && !next) {
                await mpvCommand('playlist-clear').catch(noop);
                await mpvCommand('set_property', 'pause', true).catch(noop);
                return;
            }
            const quiet = pause === true;
            if (quiet) {
                await invoke('mpv_quiet', { on: true });
            }
            try {
                if (current) {
                    await mpvLoad(current, 'replace').catch(() => mpvPlayNow().catch(noop));
                    if (next) {
                        await mpvLoad(next, 'append');
                    }
                }
                if (pause) {
                    await mpvCommand('set_property', 'pause', true);
                } else if (pause === false) {
                    await mpvPlayNow();
                }
            } finally {
                if (quiet) {
                    await invoke('mpv_quiet', { on: false }).catch(noop);
                }
            }
        }).catch(mpvQuietly('queue'));
    },
    // a new next song (the queue changed while this one plays)
    setQueueNext: (url?: string) => {
        mpvInTurn(async () => {
            const count = await mpvCommand('get_property', 'playlist-count');
            if (typeof count === 'number' && count > 1) {
                await mpvCommand('playlist-remove', 1);
            }
            if (url) {
                await mpvLoad(url, 'append');
            }
        }).catch(mpvQuietly('next song'));
    },
    stop: () => mpvSend('stop'),
    updateMetadata: (data) => {
        mpvMetadata = data;
    },
    volume: (value: number) => {
        const volume = Number(value);
        if (!Number.isFinite(volume) || volume < 0 || volume > 100) return;
        // A fade sends a volume every 10 ms. While one is still waiting at the end of the queue,
        // just change its value, so play/pause/skip do not wait behind dozens of steps.
        if (mpvVolumeWaiting && mpvVolumeWaiting.turn === mpvTurnCount) {
            mpvVolumeWaiting.value = volume;
            return;
        }
        const waiting = { turn: 0, value: volume };
        mpvInTurn(() => {
            if (mpvVolumeWaiting === waiting) mpvVolumeWaiting = null;
            return mpvCommand('set_property', 'volume', waiting.value);
        }).catch(mpvQuietly('set_property'));
        waiting.turn = mpvTurnCount;
        mpvVolumeWaiting = waiting;
    },
};

// The system's media controls (src-tauri/src/media.rs): Windows' media overlay, lock screen and media keys
// (SMTC), MPRIS on Linux. The page's MPRIS hook sends what plays on Linux (and macOS, which has none yet);
// on Windows the player store does (startWindowsMedia, below).
type MediaSong = QueueSong | undefined;

const mediaUpdate = (update: Record<string, unknown> & { kind: string }) =>
    fire('media_update', { update });

const names = (list?: null | { name?: null | string }[]) =>
    (list ?? []).map((item) => item?.name ?? '').filter(Boolean);

// a radio station is a song without a server
const toMediaSong = (song: MediaSong, imageUrl?: null | string) => {
    if (!song?.id) {
        return null;
    }
    const radio = song._serverId === '';
    const artists = names(song.artists);
    const whole = (n?: null | number) => (n && n > 0 ? Math.round(n) : null);
    return {
        album: song.album ?? '',
        albumArtists: names(song.albumArtists),
        artists: artists.length ? artists : song.artistName ? [song.artistName] : [],
        // the system fetches the cover itself: only a web address will do
        artUrl: !radio && imageUrl && /^https?:\/\//i.test(imageUrl) ? imageUrl : null,
        discNumber: whole(song.discNumber),
        // the page keeps milliseconds
        duration: !radio && song.duration ? song.duration / 1000 : null,
        genres: names(song.genres),
        id: String(song.id),
        radio,
        title: song.name ?? '',
        trackNumber: whole(song.trackNumber),
    };
};

const mpris: Api['mpris'] = {
    requestPosition: onData('request-position'),
    requestSeek: onData('request-seek'),
    requestToggleRepeat: onData('mpris-request-toggle-repeat'),
    requestToggleShuffle: onData('mpris-request-toggle-shuffle'),
    requestVolume: onData('request-volume'),
    updateLyrics: (text) => mediaUpdate({ kind: 'lyrics', text: String(text ?? '') }),
    updatePosition: (seconds) => mediaUpdate({ kind: 'position', seconds: Number(seconds) || 0 }),
    updateRepeat: (repeat) => mediaUpdate({ kind: 'repeat', repeat }),
    updateSeek: (seconds) => mediaUpdate({ kind: 'seeked', seconds: Number(seconds) || 0 }),
    updateShuffle: (on) => mediaUpdate({ kind: 'shuffle', on: !!on }),
    updateSong: (song, imageUrl) =>
        mediaUpdate({ kind: 'song', song: toMediaSong(song, imageUrl) }),
    updateStatus: (status) => mediaUpdate({ kind: 'status', status }),
    updateVolume: (volume) => mediaUpdate({ kind: 'volume', volume: Number(volume) || 0 }),
};

// Windows: the page's MPRIS hook is for Linux and macOS, so the player store (and the radio) feed Windows'
// media controls from here, and their shuffle, repeat and position requests go back to it. The stores are
// loaded once the page has started (they read window.api as they load, which install.ts sets). Windows shows
// the controls only while the "Enable media session" setting is on (media.rs keeps what plays either way).
const startWindowsMedia = async () => {
    const [players, timestamps, radios, images, events, types] = await Promise.all([
        import('/@/renderer/store/player.store'),
        import('/@/renderer/store/timestamp.store'),
        import('/@/renderer/features/radio/hooks/use-radio-player'),
        import('/@/renderer/components/item-image/item-image'),
        import('/@/renderer/events/event-emitter'),
        import('/@/shared/types/domain-types'),
    ]);
    const store = players.usePlayerStoreBase;
    const radioStore = radios.useRadioStore;

    let shownSong = '';
    let shownStatus = '';
    const show = () => {
        const radio = radioStore.getState();
        let song: null | ReturnType<typeof toMediaSong>;
        let status: string;
        if (radio.currentStreamUrl) {
            const station = radio.stationName || '';
            const artist = radio.metadata?.artist || station;
            song = {
                album: station,
                albumArtists: [],
                artists: artist ? [artist] : [],
                artUrl: null,
                discNumber: null,
                duration: null,
                genres: [],
                id: `radio-${station || 'unknown'}`,
                radio: true,
                title: radio.metadata?.title || station || 'Radio',
                trackNumber: null,
            };
            status = radio.isPlaying ? 'playing' : 'paused';
        } else {
            const current = store.getState().getCurrentSong();
            const image = current
                ? images.getItemImageUrl({
                      id: current.imageId || undefined,
                      imageUrl: current.imageUrl,
                      itemType: types.LibraryItem.SONG,
                      type: 'itemCard',
                  })
                : undefined;
            song = toMediaSong(current, image);
            status = store.getState().player.status;
        }
        const key = JSON.stringify(song);
        if (key !== shownSong) {
            shownSong = key;
            mediaUpdate({ kind: 'song', song });
        }
        if (status !== shownStatus) {
            shownStatus = status;
            mediaUpdate({ kind: 'status', status });
        }
    };

    const { player } = store.getState();
    show();
    mediaUpdate({ kind: 'repeat', repeat: player.repeat });
    mediaUpdate({ kind: 'shuffle', on: player.shuffle !== 'none' });
    players.subscribeCurrentTrack(show);
    players.subscribePlayerStatus(show);
    radioStore.subscribe(show);
    players.subscribePlayerRepeat(({ repeat }) => mediaUpdate({ kind: 'repeat', repeat }));
    players.subscribePlayerShuffle(({ shuffle }) =>
        mediaUpdate({ kind: 'shuffle', on: shuffle !== 'none' }),
    );
    // the overlay's progress bar: often enough (the Rust side shows it every few seconds while playing)
    let sentAt = 0;
    timestamps.subscribePlayerProgress(({ timestamp }) => {
        if (Date.now() - sentAt >= 1000) {
            sentAt = Date.now();
            mediaUpdate({ kind: 'position', seconds: Number(timestamp) || 0 });
        }
    });
    events.eventEmitter.on('PLAYER_SEEK_TO_TIMESTAMP', ({ timestamp }) => {
        sentAt = Date.now();
        mediaUpdate({ kind: 'seeked', seconds: Number(timestamp) || 0 });
    });

    bus.on('request-position', (_event, data: { position: number }) =>
        store.getState().mediaSeekToTimestamp(data.position),
    );
    bus.on('mpris-request-toggle-repeat', () => store.getState().toggleRepeat());
    bus.on('mpris-request-toggle-shuffle', () => store.getState().toggleShuffle());
};

if (info.platform === 'windows') {
    const start = () =>
        setTimeout(() => {
            startWindowsMedia().catch((error) =>
                console.warn('[desktop] Windows media controls', error),
            );
        }, 1000);
    if (document.readyState === 'complete') {
        start();
    } else {
        window.addEventListener('load', start, { once: true });
    }
}

// TODO(tauri): the phone remote (an http + websocket server in the Electron main process)
const remoteOff = async (enabled?: boolean) => (enabled ? NOT_YET : null);
const remote: Api['remote'] = {
    requestAddToPlaylist: noop,
    requestAlbums: noop,
    requestClearQueue: noop,
    requestFavorite: noop,
    requestPlayAlbum: noop,
    requestPlaylists: noop,
    requestPlayPlaylist: noop,
    requestPlayRadio: noop,
    requestPlayTrack: noop,
    requestPlayTrackRadio: noop,
    requestPosition: noop,
    requestQueueJump: noop,
    requestRadio: noop,
    requestRating: noop,
    requestRemoveFromQueue: noop,
    requestReorderQueue: noop,
    requestSeek: noop,
    requestTracks: noop,
    requestVolume: noop,
    respondAlbums: noop,
    respondOperation: noop,
    respondPlaylists: noop,
    respondRadio: noop,
    respondTracks: noop,
    setRemoteEnabled: (enabled: boolean) => remoteOff(enabled),
    setRemotePort: () => remoteOff(false),
    updateAccentColor: noop,
    updateConfirmQueueChangesSetting: noop,
    updateFavorite: noop,
    updatePassword: noop,
    updatePlayback: noop,
    updatePosition: noop,
    updateQueue: noop,
    updateRadioStatus: noop,
    updateRating: noop,
    updateRepeat: noop,
    updateSetting: (enabled: boolean) => remoteOff(enabled),
    updateShuffle: noop,
    updateSong: noop,
    updateUsername: noop,
    updateVolume: noop,
};

// casting to speakers on the local network (DLNA / UPnP, Sonos groups): src-tauri/src/dlna
type DlnaAnswer<K extends keyof Api['dlnaPlayer']> = Awaited<ReturnType<Api['dlnaPlayer'][K]>>;

const NO_SPEAKER: DlnaAnswer<'connect'> = {
    currentDuration: 0,
    currentPosition: 0,
    currentTransportState: '',
    currentUri: '',
    nextUri: '',
    success: false,
    volume: 0,
};

const dlnaPlayer: Api['dlnaPlayer'] = {
    addGroupMember: (device) =>
        invoke<DlnaAnswer<'addGroupMember'>>('dlna_group_add', { device }).catch(() => ({
            success: false,
        })),
    cancelSpeedFile: () => fire('dlna_speed_cancel'),
    checkSpeedFile: (data) =>
        invoke<DlnaAnswer<'checkSpeedFile'>>('dlna_speed_check', { data }).catch(() => null),
    clearNextUrl: () => fire('dlna_clear_next'),
    connect: (device) =>
        invoke<DlnaAnswer<'connect'>>('dlna_connect', { device }).catch(() => NO_SPEAKER),
    // sped-up copies are served by the Rust side itself (prepareSpeedFile / checkSpeedFile)
    createSpeedProxy: nothing,
    destroySpeedProxy: () => fire('dlna_speed_stop'),
    disconnect: () => invoke<boolean>('dlna_disconnect').catch(() => true),
    disconnectPassive: () => invoke<boolean>('dlna_disconnect_passive').catch(() => true),
    discover: () => invoke<DlnaAnswer<'discover'>>('dlna_discover').catch(() => []),
    getGroupState: () => invoke<DlnaAnswer<'getGroupState'>>('dlna_group_state').catch(() => []),
    getPosition: () => invoke<number>('dlna_get_position').catch(() => 0),
    getSpeakerProperties: (deviceId) =>
        invoke<DlnaAnswer<'getSpeakerProperties'>>('dlna_speaker_properties', { deviceId }).catch(
            () => null,
        ),
    mute: (muted) => fire('dlna_mute', { muted }),
    pause: () => fire('dlna_pause'),
    play: () => fire('dlna_play'),
    playUrl: (url, metadata, options) =>
        fire('dlna_play_url', { data: { metadata, url, ...options } }),
    prepareSpeedFile: (data) => invoke('dlna_speed_prepare', { data }).catch(() => null),
    removeGroupMember: (deviceId) =>
        invoke<DlnaAnswer<'removeGroupMember'>>('dlna_group_remove', { deviceId }).catch(() => ({
            success: false,
        })),
    seek: (seconds) => fire('dlna_seek', { seconds }),
    setGroupMemberMute: (deviceId, muted) => fire('dlna_group_member_mute', { deviceId, muted }),
    setGroupMemberVolume: (deviceId, volume) =>
        fire('dlna_group_member_volume', { deviceId, volume }),
    setNextUrl: (url, metadata) => fire('dlna_set_next_url', { metadata, url }),
    setRadioMode: (enabled) => fire('dlna_set_radio_mode', { enabled }),
    setSpeakerProperty: (deviceId, property, value) =>
        fire('dlna_set_speaker_property', { deviceId, property, value }),
    stop: () => fire('dlna_stop'),
    volume: (value) => fire('dlna_volume', { value }),
};

const dlnaPlayerListener: Api['dlnaPlayerListener'] = {
    rendererCurrentTime: onEvent('renderer-dlna-current-time'),
    rendererDlnaConnectPlayback: onEvent('renderer-dlna-connect-playback'),
    rendererDlnaDiscoveryUpdate: onEvent('renderer-dlna-discovery-update'),
    rendererDlnaGroupMemberVolume: onEvent('renderer-dlna-group-member-volume'),
    rendererDlnaGroupState: onEvent('renderer-dlna-group-state'),
    rendererDlnaPrevTrack: onEvent('renderer-dlna-prev-track'),
    rendererDlnaToast: onEvent('renderer-dlna-toast'),
    rendererDlnaTrackEnded: onEvent('renderer-dlna-track-ended'),
    rendererDlnaTransportState: onEvent('renderer-dlna-transport-state'),
    rendererDlnaVolume: onEvent('renderer-dlna-volume'),
    rendererTrackEnded: onEvent('renderer-dlna-track-ended'),
};

export const tauriApi: Api = {
    // TODO(tauri): servers on the local network (UDP broadcast in the Electron main process)
    autodiscover: { discover: async () => undefined },
    browser,
    // TODO(tauri): theme files from the app folder
    customThemes: {
        get: async () => [],
        onUpdate: () => noop as unknown as ReturnType<Api['customThemes']['onUpdate']>,
        openFolder: async () => false,
        reload: async () => [],
    },
    discordRpc,
    dlnaPlayer,
    dlnaPlayerListener,
    // the page cannot see file paths in Tauri (custom font files pick a path through openFileSelector)
    getPathForFile: () => '',
    ipc,
    localSettings,
    lyrics,
    mpris,
    mpvPlayer,
    mpvPlayerListener,
    remote,
    utils,
    visualizer: { setLocalSurfaceVisible: noop },
};
