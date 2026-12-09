import { ipcRenderer, OpenDialogOptions, webFrame } from 'electron';

import { TitleTheme } from '/@/shared/types/types';

const set = (
    property: string,
    value: boolean | Record<string, unknown> | string | string[] | undefined,
) => {
    ipcRenderer.send('settings-set', { property, value });
};

const setSync = async (
    property: string,
    value: boolean | null | Record<string, unknown> | string | string[],
) => {
    return ipcRenderer.invoke('settings-set-sync', { property, value });
};

const get = async (property: string) => {
    return ipcRenderer.invoke('settings-get', { property });
};

const restart = () => {
    ipcRenderer.send('app-restart');
};

const enableMediaKeys = () => {
    ipcRenderer.send('global-media-keys-enable');
};

const disableMediaKeys = () => {
    ipcRenderer.send('global-media-keys-disable');
};

const passwordGet = async (server: string): Promise<null | string> => {
    return ipcRenderer.invoke('password-get', server);
};

const passwordRemove = (server: string) => {
    ipcRenderer.send('password-remove', server);
};

const passwordSet = async (password: string, server: string): Promise<boolean> => {
    return ipcRenderer.invoke('password-set', password, server);
};

// (0.17) the vault (src/renderer/auth/vault.ts): passwords and the login itself, encrypted by the system
const vaultAvailable = async (): Promise<boolean> => {
    return ipcRenderer.invoke('vault-available');
};

const vaultGet = async (key: string): Promise<null | string> => {
    return ipcRenderer.invoke('vault-get', key);
};

const vaultRemove = async (key: string): Promise<void> => {
    return ipcRenderer.invoke('vault-remove', key);
};

const vaultSet = async (key: string, value: string): Promise<boolean> => {
    return ipcRenderer.invoke('vault-set', key, value);
};

const setZoomFactor = (zoomFactor: number) => {
    webFrame.setZoomFactor(zoomFactor / 100);
};

const fontError = (cb: (file: string) => void) => {
    ipcRenderer.on('custom-font-error', (_, file) => cb(file));
};

const themeSet = (theme: TitleTheme): void => {
    ipcRenderer.send('theme-set', theme);
};

const openFileSelector = async (options?: OpenDialogOptions) => {
    const result = await ipcRenderer.invoke('open-file-selector', options);
    return result;
};

export const toServerType = (value?: string): null | string => {
    switch (value?.toLowerCase()) {
        case 'jellyfin':
            return 'jellyfin';
        case 'navidrome':
            return 'navidrome';
        case 'subsonic':
            return 'subsonic';
        default:
            return null;
    }
};

const SERVER_TYPE = toServerType(process.env.SERVER_TYPE);

const env = {
    LEGACY_AUTHENTICATION:
        SERVER_TYPE !== null
            ? process.env.LEGACY_AUTHENTICATION?.toLocaleLowerCase() === 'true'
            : false,
    REMOTE_URL: process.env.REMOTE_URL ?? '',
    SERVER_LOCK:
        SERVER_TYPE !== null ? process.env.SERVER_LOCK?.toLocaleLowerCase() === 'true' : false,
    SERVER_NAME: process.env.SERVER_NAME ?? '',
    SERVER_TYPE,
    SERVER_URL: process.env.SERVER_URL ?? 'http://',
    START_MAXIMIZED: undefined as boolean | undefined,
};

get('maximized').then((value) => {
    env.START_MAXIMIZED = value as boolean | undefined;
});

export const localSettings = {
    disableMediaKeys,
    enableMediaKeys,
    env,
    fontError,
    get,
    openFileSelector,
    passwordGet,
    passwordRemove,
    passwordSet,
    restart,
    set,
    setSync,
    setZoomFactor,
    themeSet,
    vaultAvailable,
    vaultGet,
    vaultRemove,
    vaultSet,
};

export type LocalSettings = typeof localSettings;
