import isElectron from 'is-electron';

import { isNativeApp, sourMedia } from '/@/renderer/features/sour/mobile/android';
import { CITRUS_BUILD } from '/@/shared/citrus';

// The vault: where a login lives on this device, outside the web page's own storage. The page's storage is
// lost whenever the address changes (home Wi-Fi vs Tailscale on the iPhone), the app moves to a new shell
// (Electron to Tauri, the iPhone web app to the real app) or the system clears website data. The vault
// survives all of that, so signing in once is enough.
//
// What's inside belongs to the person, not to one app: the next Sour apps read the same entries (where the
// system lets apps share them, like the desktop keychain), so they don't ask again either.
//
//   Tauri:    window.sourVault, the system keychain through Rust (Credential Manager, Keychain, libsecret)
//   Electron: safeStorage (DPAPI, Keychain, libsecret) in the app's own config file
//   Android:  an AndroidKeyStore AES-GCM key (SourMediaPlugin.java), left out of backups
//   iPhone:   the Keychain, this device only (SourMedia.swift)
//   browser:  memory only. A web page on an http address has no safe place for a password, so the web
//             version asks again when the music server's token runs out.
//
// Entries (each well under 2.5 KB, the Windows Credential Manager limit):
//   pw:<serverId>    the music server password ("Keep me signed in")
//   auth:<serverId>  the server entry and its tokens (see restore.ts)
//   auth             which server is the current one
//   hermes           Hermes Music's addresses, its id and your Sour profile key
//   device           this device's name for Hermes Music (one key per device, see sour-presence.tsx)

export interface NdLoginResult {
    id?: string;
    isAdmin?: boolean;
    subsonicSalt: string;
    subsonicToken: string;
    token: string;
    username?: string;
}

export type VaultKind = 'electron' | 'memory' | 'native' | 'tauri';

interface Backend {
    available: () => Promise<boolean>;
    get: (key: string) => Promise<null | string>;
    kind: VaultKind;
    remove: (key: string) => Promise<void>;
    set: (key: string, value: string) => Promise<boolean>;
}

// what the Tauri shell puts on window (desktop-tauri): the password never comes back into the page when the
// shell signs in to Navidrome itself (ndLogin)
interface TauriVaultBridge {
    available?: () => boolean | Promise<boolean>;
    get: (key: string) => null | Promise<null | string | undefined> | string | undefined;
    ndLogin?: (serverKey: string, base: string, username?: string) => Promise<NdLoginResult | null>;
    remove: (key: string) => Promise<unknown> | unknown;
    set: (key: string, value: string) => Promise<unknown> | unknown;
}

// this app's name for Hermes Music's per-device keys (the next Sour apps get their own)
export const APP_ID = CITRUS_BUILD ? 'citrus-player' : 'sour-player';

const MAX_KEY = 120;
const MAX_VALUE = 2400;

const tauriBridge = (): TauriVaultBridge | undefined => {
    if (typeof window === 'undefined') return undefined;
    const bridge = (window as unknown as { sourVault?: TauriVaultBridge }).sourVault;
    return bridge && typeof bridge.get === 'function' ? bridge : undefined;
};

const memory = new Map<string, string>();
const memoryBackend: Backend = {
    available: async () => false,
    get: async (key) => memory.get(key) ?? null,
    kind: 'memory',
    remove: async (key) => {
        memory.delete(key);
    },
    set: async (key, value) => {
        memory.set(key, value);
        return true;
    },
};

const tauriBackend = (bridge: TauriVaultBridge): Backend => ({
    available: async () => {
        try {
            return bridge.available ? Boolean(await bridge.available()) : true;
        } catch {
            return false;
        }
    },
    get: async (key) => {
        const value = await bridge.get(key);
        return typeof value === 'string' ? value : null;
    },
    kind: 'tauri',
    remove: async (key) => {
        await bridge.remove(key);
    },
    set: async (key, value) => {
        await bridge.set(key, value);
        return true;
    },
});

const electronBackend = (): Backend | undefined => {
    const settings = window.api?.localSettings;
    if (!settings?.vaultGet) return undefined;
    return {
        available: () => settings.vaultAvailable(),
        get: (key) => settings.vaultGet(key),
        kind: 'electron',
        remove: (key) => settings.vaultRemove(key),
        set: (key, value) => settings.vaultSet(key, value),
    };
};

// the Android and iPhone apps from 0.17 on (an older app answers "not implemented": memory only then)
const nativeBackend: Backend = {
    available: async () => {
        try {
            await sourMedia('vaultGet', { key: 'device' });
            return true;
        } catch {
            return false;
        }
    },
    get: async (key) => {
        const res = await sourMedia('vaultGet', { key });
        return typeof res?.value === 'string' ? res.value : null;
    },
    kind: 'native',
    remove: async (key) => {
        await sourMedia('vaultRemove', { key });
    },
    set: async (key, value) => {
        await sourMedia('vaultSet', { key, value });
        return true;
    },
};

let chosen: Backend | undefined;
let usable: Promise<boolean> | undefined;

const pickBackend = (): Backend => {
    if (chosen) return chosen;
    const bridge = tauriBridge();
    if (bridge) chosen = tauriBackend(bridge);
    else if (isElectron()) chosen = electronBackend() ?? memoryBackend;
    else if (isNativeApp()) chosen = nativeBackend;
    else chosen = memoryBackend;
    return chosen;
};

// the real backend once it said it works, memory otherwise (Linux without a keyring, an old phone app)
const backend = async (): Promise<Backend> => {
    const b = pickBackend();
    if (b === memoryBackend) return b;
    usable ??= b.available().catch(() => false);
    return (await usable) ? b : memoryBackend;
};

const okKey = (key: string) => typeof key === 'string' && key.length > 0 && key.length <= MAX_KEY;

export const vault = {
    // true when a password can be kept on this device (shows "Keep me signed in")
    available: async (): Promise<boolean> => (await backend()) !== memoryBackend,

    get: async (key: string): Promise<null | string> => {
        if (!okKey(key)) return null;
        try {
            return await (await backend()).get(key);
        } catch {
            return null;
        }
    },

    getJson: async <T>(key: string): Promise<null | T> => {
        const text = await vault.get(key);
        if (!text) return null;
        try {
            return JSON.parse(text) as T;
        } catch {
            return null;
        }
    },

    // which kind of vault this device has (known right away, before it was asked whether it works)
    kind: (): VaultKind => pickBackend().kind,

    // Tauri signs in to Navidrome itself with the saved password: only the new tokens come back
    // (the user name goes along: the saved password is only the password)
    ndLogin: async (
        serverKey: string,
        base: string,
        username?: string,
    ): Promise<NdLoginResult | null | undefined> => {
        const bridge = tauriBridge();
        // no password store (Linux without a keyring): the password is in memory here, sign in from it
        if (!bridge?.ndLogin || (await backend()) === memoryBackend) return undefined;
        return bridge.ndLogin(serverKey, base, username);
    },

    remove: async (key: string): Promise<void> => {
        if (!okKey(key)) return;
        memory.delete(key);
        try {
            await (await backend()).remove(key);
        } catch {
            // nothing saved there
        }
    },

    set: async (key: string, value: string): Promise<boolean> => {
        if (!okKey(key) || typeof value !== 'string' || value.length > MAX_VALUE) return false;
        try {
            return await (await backend()).set(key, value);
        } catch {
            return false;
        }
    },

    setJson: (key: string, value: unknown): Promise<boolean> =>
        vault.set(key, JSON.stringify(value)),
};

// shown right away (before the vault answered): the box appears where a password can be kept
export const canKeepPassword = (): boolean => pickBackend() !== memoryBackend;

export const passwordKey = (serverId: string) => `pw:${serverId}`;
export const authKey = (serverId: string) => `auth:${serverId}`;
export const AUTH_INDEX = 'auth';
export const HERMES_KEY = 'hermes';
export const DEVICE_KEY = 'device';

export const getSavedPassword = (serverId: string) => vault.get(passwordKey(serverId));

export const savePassword = (serverId: string, password: string) =>
    password ? vault.set(passwordKey(serverId), password) : Promise.resolve(false);

export const forgetPassword = (serverId: string) => vault.remove(passwordKey(serverId));
