import type { Me } from '/@/renderer/features/sour/api/sour-api';

import {
    AUTH_INDEX,
    authKey,
    DEVICE_KEY,
    forgetPassword,
    HERMES_KEY,
    vault,
} from '/@/renderer/auth/vault';
import { useHermesVideoStore } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { useAuthStore } from '/@/renderer/store/auth.store';
import { logger } from '/@/renderer/utils/logger';
import { ServerListItemWithCredential, ServerType } from '/@/shared/types/domain-types';

// Your login lives in two places: the page's own storage (fast, but lost when the address or the app's shell
// changes, see vault.ts) and the vault. restoreSession() runs before the app shows anything: when the page's
// storage has no signed-in server but the vault does, it brings the login back (the server, its tokens and
// addresses, Hermes Music's address and your Sour profile key). startVaultMirror() keeps the vault up to date.
// Nothing is restored after an explicit Sign out (forgetSession) or with "Keep me signed in" off.

interface AuthIndex {
    current: string;
}

interface AuthRecord {
    addresses?: string[];
    credential: string;
    hermesId?: string;
    id: string;
    isAdmin?: boolean;
    name: string;
    ndCredential?: string;
    remoteUrl?: string;
    type: ServerType;
    url: string;
    userId: null | string;
    username: string;
    v: 1;
}

interface HermesRecord {
    id?: string;
    me?: Me | null;
    url?: string;
    urls?: string[];
}

const DEVICE_STORAGE = 'sour-device';
const RESTORE_TIMEOUT_MS = 2500;
// a new Navidrome token comes with almost every answer: the vault gets it at most this often
const TOKEN_REFRESH_MS = 10 * 60000;

const toRecord = (server: ServerListItemWithCredential): AuthRecord => ({
    addresses: (server.addresses ?? []).slice(0, 6),
    credential: server.credential,
    hermesId: server.hermesId,
    id: server.id,
    isAdmin: server.isAdmin,
    name: server.name,
    ndCredential: server.ndCredential,
    remoteUrl: server.remoteUrl,
    type: server.type,
    url: server.url,
    userId: server.userId,
    username: server.username,
    v: 1,
});

const fromRecord = (record: AuthRecord): ServerListItemWithCredential => ({
    addresses: record.addresses,
    credential: record.credential,
    hermesId: record.hermesId,
    id: record.id,
    isAdmin: record.isAdmin,
    name: record.name,
    ndCredential: record.ndCredential,
    remoteUrl: record.remoteUrl,
    savePassword: true,
    type: record.type,
    url: record.url,
    userId: record.userId,
    username: record.username,
});

const validRecord = (record: AuthRecord | null, id: string): record is AuthRecord =>
    !!record &&
    record.id === id &&
    typeof record.url === 'string' &&
    typeof record.username === 'string' &&
    typeof record.credential === 'string' &&
    Object.values(ServerType).includes(record.type);

const restoreServer = async (index: AuthIndex | null) => {
    const auth = useAuthStore.getState();
    if (auth.currentServer || !index?.current) return;
    const record = await vault.getJson<AuthRecord>(authKey(index.current));
    if (!validRecord(record, index.current)) return;
    // a sign-in made meanwhile wins
    if (useAuthStore.getState().currentServer) return;

    const { actions, serverList } = useAuthStore.getState();
    const here = serverList[record.id];
    if (here) {
        // keep what this page has; fill in what it lost
        actions.updateServer(record.id, {
            addresses: [...new Set([...(here.addresses ?? []), ...(record.addresses ?? [])])],
            ...(!here.credential && record.credential
                ? { credential: record.credential, ndCredential: record.ndCredential }
                : {}),
            ...(!here.hermesId && record.hermesId ? { hermesId: record.hermesId } : {}),
        });
    } else {
        actions.addServer(fromRecord(record));
    }
    const restored = useAuthStore.getState().serverList[record.id];
    if (restored) {
        actions.setCurrentServer(restored);
        logger.info('Login restored from the vault', { serverId: record.id });
    }
};

const restoreHermes = (record: HermesRecord | null) => {
    if (!record) return;
    const hermes = useHermesVideoStore.getState();
    if (!hermes.url && typeof record.url === 'string' && record.url) {
        hermes.actions.setUrl(record.url);
    }
    hermes.actions.learn({
        id: typeof record.id === 'string' ? record.id : undefined,
        urls: Array.isArray(record.urls) ? record.urls.filter((u) => typeof u === 'string') : [],
    });

    const me = record.me;
    const sour = useSourStore.getState();
    if (sour.me || !me || typeof me.id !== 'string' || typeof me.key !== 'string') return;
    // only the profile of the account signed in here (another account signs in to Hermes by itself)
    const account = useAuthStore.getState().currentServer?.username?.trim().toLowerCase();
    if (me.account && account && me.account !== account) return;
    sour.setMe({ account: me.account ?? null, id: me.id, key: me.key });
};

// this device's name for Hermes Music: the same on every address and in every shell (the vault's wins)
const restoreDevice = async (saved: null | string) => {
    try {
        const local = localStorage.getItem(DEVICE_STORAGE);
        if (saved && /^[\w-]{4,40}$/.test(saved)) {
            if (local !== saved) localStorage.setItem(DEVICE_STORAGE, saved);
            return;
        }
        const id = local || Math.random().toString(36).slice(2, 10);
        if (!local) localStorage.setItem(DEVICE_STORAGE, id);
        await vault.set(DEVICE_KEY, id);
    } catch {
        // no storage: presence uses "unknown"
    }
};

const restore = async () => {
    const [index, hermes, device] = await Promise.all([
        vault.getJson<AuthIndex>(AUTH_INDEX),
        vault.getJson<HermesRecord>(HERMES_KEY),
        vault.get(DEVICE_KEY),
    ]);
    await restoreDevice(device);
    await restoreServer(index);
    restoreHermes(hermes);
};

// Before the app shows anything. Never waits long: a slow keychain means one more login screen, not a
// blank window.
export const restoreSession = async (): Promise<void> => {
    try {
        await Promise.race([
            restore(),
            new Promise((resolve) => setTimeout(resolve, RESTORE_TIMEOUT_MS)),
        ]);
    } catch (error) {
        logger.warn('Login restore failed', { error: (error as Error).message });
    }
};

// ---- keeping the vault up to date ----

let lastAuthText = '';
let lastAuthShape = '';
let lastAuthAt = 0;
let lastIndexText = '';
let lastHermesText = '';
// servers whose login was taken out of the vault because "Keep me signed in" is off
const dropped = new Set<string>();

// An explicit Sign out (or removing the server): this login is gone from the vault too, password included.
export const forgetSession = async (serverId: string) => {
    lastAuthText = '';
    lastAuthShape = '';
    await Promise.all([forgetPassword(serverId), vault.remove(authKey(serverId))]);
    const index = await vault.getJson<AuthIndex>(AUTH_INDEX);
    if (!index || index.current === serverId) {
        await vault.remove(AUTH_INDEX);
        lastIndexText = '';
    }
};

const writeAuth = async () => {
    const { currentServer, serverList } = useAuthStore.getState();
    // signed out, or between two logins: the vault keeps what it has
    if (!currentServer || !currentServer.credential) return;
    const server = serverList[currentServer.id] ?? currentServer;
    if (server.savePassword === false) {
        // "Keep me signed in" is off: nothing of this login stays outside the page
        if (!dropped.has(server.id)) {
            dropped.add(server.id);
            await forgetSession(server.id);
        }
        return;
    }
    dropped.delete(server.id);
    const record = toRecord(server);
    const text = JSON.stringify(record);
    const shape = JSON.stringify({ ...record, ndCredential: undefined });
    const onlyToken = shape === lastAuthShape && text !== lastAuthText;
    if (text !== lastAuthText && !(onlyToken && Date.now() - lastAuthAt < TOKEN_REFRESH_MS)) {
        if (await vault.set(authKey(server.id), text)) {
            lastAuthText = text;
            lastAuthShape = shape;
            lastAuthAt = Date.now();
        }
    }
    const indexText = JSON.stringify({ current: server.id } satisfies AuthIndex);
    if (indexText !== lastIndexText && (await vault.set(AUTH_INDEX, indexText))) {
        lastIndexText = indexText;
    }
};

const writeHermes = async () => {
    const { id, url, urls } = useHermesVideoStore.getState();
    const me = useSourStore.getState().me;
    if (!url && !me) return;
    const record: HermesRecord = {
        id: id || undefined,
        // an admin looking after a friend's profile ("as") isn't their own login
        me: me && !me.as ? { account: me.account ?? null, id: me.id, key: me.key } : undefined,
        url: url || undefined,
        urls: urls.slice(0, 6),
    };
    const text = JSON.stringify(record);
    if (text === lastHermesText) return;
    if (await vault.set(HERMES_KEY, text)) lastHermesText = text;
};

const later = (run: () => Promise<void>, ms: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = undefined;
            run().catch(() => undefined);
        }, ms);
    };
};

let mirroring = false;

export const startVaultMirror = () => {
    if (mirroring) return;
    mirroring = true;
    const authLater = later(writeAuth, 1500);
    const hermesLater = later(writeHermes, 1500);
    useAuthStore.subscribe((state, prev) => {
        if (state.currentServer !== prev.currentServer || state.serverList !== prev.serverList) {
            authLater();
        }
    });
    useHermesVideoStore.subscribe((state, prev) => {
        if (state.url !== prev.url || state.urls !== prev.urls || state.id !== prev.id) {
            hermesLater();
        }
    });
    useSourStore.subscribe((state, prev) => {
        if (state.me !== prev.me) hermesLater();
    });
    authLater();
    hermesLater();
};
