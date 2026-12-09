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

// The Electron preload's window.api (src/preload), backed by the Tauri shell, so the page runs unchanged.
// What the Rust side does: src-tauri/src. Parts the desktop app does not have yet (the mpv engine, DLNA
// speakers, the phone remote, MPRIS / media keys through the system, the tag editor, theme files) answer
// "nothing here" in the same shapes, so the page shows them as empty.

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
            relaunch().catch(noop);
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
            // TODO(tauri): Windows taskbar thumbnail buttons (ITaskbarList3) - not in the first version
            return;
        case 'sour-update-ring':
            void setUpdateRing(String(args[0]));
            return;
        case 'window-close':
            fire('window_close');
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
    exit: () => fire('window_close'),
    maximize: () => void getCurrentWindow().maximize().catch(noop),
    minimize: () => fire('window_minimize'),
    quit: () => fire('app_quit'),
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
    restart: () => void relaunch().catch(noop),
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
    hermesUpdateInstall: () => fire('update_install'),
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
    rendererMpvReconnect: onData('renderer-player-mpv-reconnect'),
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

// TODO(tauri): the mpv engine. The page only plays through the browser engine in the desktop app for
// now (install.ts moves a saved "mpv" choice back to it).
const mpvPlayer: Api['mpvPlayer'] = {
    autoNext: noop,
    cleanup: nothing,
    currentTime: noop,
    getAudioDevices: async () => [],
    getCurrentTime: async () => 0,
    getMetadata: nothing,
    getStreamMetadata: nothing,
    initialize: nothing,
    isRunning: async () => false,
    mute: noop,
    next: noop,
    pause: noop,
    play: noop,
    previous: noop,
    quit: noop,
    restart: nothing,
    seek: noop,
    seekTo: noop,
    setProperties: noop,
    setQueue: noop,
    setQueueNext: noop,
    stop: noop,
    updateMetadata: noop,
    volume: noop,
};

// TODO(tauri): system media controls (Windows SMTC / MPRIS / macOS Now Playing) through the Rust side
const mpris: Api['mpris'] = {
    requestPosition: onData('request-position'),
    requestSeek: onData('request-seek'),
    requestToggleRepeat: onData('mpris-request-toggle-repeat'),
    requestToggleShuffle: onData('mpris-request-toggle-shuffle'),
    requestVolume: onData('request-volume'),
    updateLyrics: noop,
    updatePosition: noop,
    updateRepeat: noop,
    updateSeek: noop,
    updateShuffle: noop,
    updateSong: noop,
    updateStatus: noop,
    updateVolume: noop,
};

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
