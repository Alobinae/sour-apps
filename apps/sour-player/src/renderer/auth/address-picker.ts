import { useHermesVideoStore } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { getServerById, useAuthStore } from '/@/renderer/store/auth.store';
import { logger } from '/@/renderer/utils/logger';
import { ServerListItem, ServerType } from '/@/shared/types/domain-types';

// Finds the address that works right now. A server (and Hermes Music) is often reachable at more than one
// address: umbrel.local or 192.168.x at home, the 100.x Tailscale address or *.ts.net away from home. Every
// address it answered at is kept (server.addresses, hermes urls); when the one in use stops answering, all of
// them are asked at once and the first good answer wins. The last address that worked goes first, and on a
// tie the home network beats Tailscale (faster, and it works when Tailscale is off).
//
// Hermes Music 3.18+ also tells which addresses it's reachable at (GET /api/status: id, addresses,
// navidromePort); Navidrome sits on the same Umbrel, so each of those hosts with Navidrome's port is an
// address for the music server too. A new address never makes a new server entry or a new login.

export interface HermesStatus {
    addresses?: unknown;
    id?: unknown;
    library?: unknown;
    navidromePort?: unknown;
    workers?: unknown;
}

export type Probe = (base: string, signal: AbortSignal) => Promise<boolean>;

const PROBE_TIMEOUT_MS = 3000;
const MAX_ADDRESSES = 8;

const clean = (url: string) => url.trim().replace(/\/+$/, '');

const hostOf = (url: string): string => {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return '';
    }
};

const portOf = (url: string): number => {
    try {
        const u = new URL(url);
        return Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    } catch {
        return 0;
    }
};

const isLanHost = (host: string) => {
    if (host.endsWith('.local') || (!host.includes('.') && !host.includes(':'))) return true;
    const p = host.split('.').map(Number);
    if (p.length !== 4 || p.some((n) => !Number.isInteger(n))) return false;
    return (
        p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168)
    );
};

const isTailscaleHost = (host: string) => {
    if (host.endsWith('.ts.net')) return true;
    const p = host.split('.').map(Number);
    return p.length === 4 && p[0] === 100 && p[1] >= 64 && p[1] <= 127;
};

// 0 = home network, 1 = Tailscale, 2 = anything else
export const addressRank = (url: string): number => {
    const host = hostOf(url);
    if (isLanHost(host)) return 0;
    if (isTailscaleHost(host)) return 1;
    return 2;
};

export const uniqueAddresses = (list: (null | string | undefined)[]): string[] =>
    [
        ...new Set(
            list
                .filter(
                    (u): u is string => typeof u === 'string' && /^https?:\/\/./i.test(u.trim()),
                )
                .map(clean),
        ),
    ].slice(0, MAX_ADDRESSES);

// asks every address at once; resolves with the best one that answered (null when none did)
export const pick = (
    list: string[],
    probe: Probe,
    prefer?: string,
    timeoutMs = PROBE_TIMEOUT_MS,
): Promise<null | string> => {
    const candidates = uniqueAddresses(list);
    if (!candidates.length) return Promise.resolve(null);
    const controller = new AbortController();

    return new Promise((resolve) => {
        const good: string[] = [];
        let waiting = candidates.length;
        let settled = false;
        let grace: ReturnType<typeof setTimeout> | undefined;
        const preferred = prefer ? clean(prefer) : undefined;

        const best = () =>
            [...good].sort(
                (a, b) =>
                    addressRank(a) - addressRank(b) ||
                    candidates.indexOf(a) - candidates.indexOf(b),
            )[0] ?? null;

        const finish = (value: null | string) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (grace) clearTimeout(grace);
            controller.abort();
            resolve(value);
        };

        const timer = setTimeout(() => finish(best()), timeoutMs);

        candidates.forEach((base) => {
            probe(base, controller.signal)
                .catch(() => false)
                .then((ok) => {
                    waiting -= 1;
                    if (settled) return;
                    if (ok) {
                        if (base === preferred) return finish(base);
                        good.push(base);
                        // a moment for the last address that worked (or one at home) to answer too
                        const preferPending = !!preferred && candidates.includes(preferred);
                        grace ??= setTimeout(() => finish(best()), preferPending ? 800 : 250);
                    }
                    if (waiting === 0) finish(best());
                    return undefined;
                });
        });
    });
};

const fetchJson = async (url: string, signal: AbortSignal): Promise<any> => {
    const res = await fetch(url, { cache: 'no-store', signal });
    if (!res.ok) return null;
    return res.json().catch(() => null);
};

// Navidrome / OpenSubsonic: ping.view answers subsonic-response JSON even without a login
export const musicServerProbe: Probe = async (base, signal) => {
    const json = await fetchJson(`${base}/rest/ping.view?v=1.16.1&c=SourPlayer&f=json`, signal);
    return !!json && typeof json === 'object' && 'subsonic-response' in json;
};

const jellyfinProbe: Probe = async (base, signal) => {
    const json = await fetchJson(`${base}/System/Info/Public`, signal);
    return !!json && typeof json === 'object' && 'Id' in json;
};

// The server entry a new login belongs to: same kind of server, same account, and the address is one it
// already answered at (or a host of the same Hermes Music). Adding it again at another address updates that
// entry instead of making a second one with its own login.
export const sameServerAs = <T extends ServerListItem>(
    list: Record<string, T>,
    login: { type: ServerType; url: string; username?: string },
): T | undefined => {
    // (a sign-in answer without a user name - some servers, the test stand-in - matches no entry)
    const user = (login.username ?? '').trim().toLowerCase();
    if (!user) return undefined;
    const url = clean(login.url);
    const host = hostOf(url);
    const hermes = useHermesVideoStore.getState();
    const hermesHosts = uniqueAddresses([hermes.url, ...hermes.urls]).map(hostOf);
    return Object.values(list).find((s) => {
        if (s.type !== login.type || (s.username ?? '').trim().toLowerCase() !== user) return false;
        if (uniqueAddresses([s.url, ...(s.addresses ?? []), s.remoteUrl]).includes(url))
            return true;
        return (
            !!hermes.id &&
            s.hermesId === hermes.id &&
            hermesHosts.includes(host) &&
            portOf(s.url) === portOf(url)
        );
    });
};

// ---- the music server ----

const pickingServer = new Map<string, Promise<null | string>>();
const lastServerPick = new Map<string, number>();

// Finds a working address for the server and makes it the one in use. Only one check per server runs at a
// time; a check that just ran (4 s) answers again without asking.
export const repickServer = (serverId: string, force = false): Promise<null | string> => {
    const running = pickingServer.get(serverId);
    if (running) return running;
    const server = getServerById(serverId);
    if (!server) return Promise.resolve(null);
    if (!force && Date.now() - (lastServerPick.get(serverId) ?? 0) < 4000) {
        return Promise.resolve(server.url);
    }
    lastServerPick.set(serverId, Date.now());

    const job = (async () => {
        const list = uniqueAddresses([server.url, ...(server.addresses ?? []), server.remoteUrl]);
        const probe = server.type === ServerType.JELLYFIN ? jellyfinProbe : musicServerProbe;
        const found = await pick(list, probe, server.url);
        const now = getServerById(serverId);
        if (found && now && found !== now.url) {
            logger.info('Music server address switched', {
                from: now.url,
                serverId,
                to: found,
            });
            useAuthStore.getState().actions.updateServer(serverId, {
                addresses: uniqueAddresses([found, ...(now.addresses ?? []), now.url]),
                url: found,
            });
        }
        return found;
    })().finally(() => pickingServer.delete(serverId));

    pickingServer.set(serverId, job);
    return job;
};

// ---- Hermes Music ----

let pickingHermes: null | Promise<null | string> = null;
let lastHermesPick = 0;

const isHermesStatus = (json: any, expectId: string): json is HermesStatus =>
    !!json &&
    typeof json === 'object' &&
    ('workers' in json || 'library' in json) &&
    (!expectId || typeof json.id !== 'string' || !json.id || json.id === expectId);

// What Hermes Music 3.18+ says about itself: its other addresses, and the music server's (same hosts, Navidrome's
// port) when the music server in use is the one next to it.
export const learnFromHermes = (base: string, status: HermesStatus) => {
    const id = typeof status.id === 'string' ? status.id : '';
    const told = Array.isArray(status.addresses)
        ? status.addresses.filter((a): a is string => typeof a === 'string')
        : [];
    if (id || told.length) useHermesVideoStore.getState().actions.learn({ id, urls: told });

    const port = Number(status.navidromePort) || 4533;
    const server = useAuthStore.getState().currentServer;
    if (!server || server.type === ServerType.JELLYFIN) return;
    const hosts = [...new Set([base, ...told].map(hostOf).filter(Boolean))];
    let serverUrl: URL;
    try {
        serverUrl = new URL(server.url);
    } catch {
        return;
    }
    const serverPort = Number(serverUrl.port) || (serverUrl.protocol === 'https:' ? 443 : 80);
    const nextToHermes =
        (!!id && server.hermesId === id) ||
        (serverPort === port && hosts.includes(serverUrl.hostname.toLowerCase()));
    if (!nextToHermes) return;
    const derived = hosts.map(
        (h) =>
            `${serverUrl.protocol}//${h.includes(':') && !h.startsWith('[') ? `[${h}]` : h}:${port}`,
    );
    const addresses = uniqueAddresses([server.url, ...(server.addresses ?? []), ...derived]);
    const same =
        addresses.length === (server.addresses ?? []).length &&
        addresses.every((a, i) => a === server.addresses?.[i]);
    if (same && (!id || server.hermesId === id)) return;
    useAuthStore.getState().actions.updateServer(server.id, {
        addresses,
        ...(id ? { hermesId: id } : {}),
    });
};

// Finds a working Hermes Music address (the same Hermes Music: its id must match) and learns its other addresses.
export const repickHermes = (force = false): Promise<null | string> => {
    if (pickingHermes) return pickingHermes;
    const { id, url, urls } = useHermesVideoStore.getState();
    const list = uniqueAddresses([url, ...urls]);
    if (!list.length) return Promise.resolve(null);
    if (!force && Date.now() - lastHermesPick < 4000) return Promise.resolve(url || null);
    lastHermesPick = Date.now();

    const statuses = new Map<string, HermesStatus>();
    const probe: Probe = async (base, signal) => {
        const json = await fetchJson(`${base}/api/status`, signal);
        if (!isHermesStatus(json, id)) return false;
        statuses.set(base, json);
        return true;
    };

    pickingHermes = (async () => {
        const found = await pick(list, probe, url);
        if (!found) return null;
        if (found !== useHermesVideoStore.getState().url) {
            logger.info('Hermes Music address switched', { from: url, to: found });
            useHermesVideoStore.getState().actions.setUrl(found);
        }
        const status = statuses.get(found);
        if (status) learnFromHermes(found, status);
        return found;
    })().finally(() => {
        pickingHermes = null;
    });
    return pickingHermes;
};

// ---- when to look again ----

let watching = false;

// at start, when the network comes back, when the app comes back to the front, and every few minutes
export const startAddressWatch = () => {
    if (watching || typeof window === 'undefined') return;
    watching = true;
    let lastLook = 0;

    const look = (force: boolean) => {
        lastLook = Date.now();
        repickHermes(force).catch(() => undefined);
        const serverId = useAuthStore.getState().currentServer?.id;
        const server = serverId ? getServerById(serverId) : null;
        if (serverId && server && (server.addresses?.length ?? 0) > 1) {
            repickServer(serverId, force).catch(() => undefined);
        }
    };

    window.addEventListener('online', () => look(true));
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - lastLook > 30000) look(true);
    });
    setInterval(() => {
        if (document.visibilityState === 'visible') repickHermes(true).catch(() => undefined);
    }, 120000);
    setTimeout(() => look(false), 2500);
};
