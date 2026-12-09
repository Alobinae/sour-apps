import { invoke } from '@tauri-apps/api/core';

// Saved logins in the system's own password store (src-tauri/src/vault.rs, service "sour-apps", shared by the
// Sour apps). Put on window.sourVault in the desktop app only, so code can check for it:
//   const vault = (window as { sourVault?: SourVault }).sourVault;
// ndLogin signs in to Navidrome with the password saved under "pw:<serverKey>"; the password never comes
// back to the page. The user name comes from the call, from that saved value when it is JSON
// {"username","password"}, or from "user:<serverKey>". It fails with "no-password", "no-username",
// "http-<status>" (429: too many tries) or "network: ...".

export interface NdLoginResult {
    subsonicSalt: string;
    subsonicToken: string;
    token: string;
    username: string;
}

export interface SourVault {
    available: () => Promise<boolean>;
    get: (key: string) => Promise<null | string>;
    ndLogin: (serverKey: string, base: string, username?: string) => Promise<NdLoginResult>;
    remove: (key: string) => Promise<void>;
    set: (key: string, value: string) => Promise<void>;
}

export const sourVault: SourVault = {
    available: () => invoke<boolean>('vault_available').catch(() => false),
    get: (key) => invoke<null | string>('vault_get', { key }),
    ndLogin: (serverKey, base, username) =>
        invoke<NdLoginResult>('nd_login', { base, serverKey, username: username ?? null }),
    remove: (key) => invoke<void>('vault_delete', { key }),
    set: (key, value) => invoke<void>('vault_set', { key, value }),
};
