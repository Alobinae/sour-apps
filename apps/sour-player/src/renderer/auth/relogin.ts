import axios, { isAxiosError } from 'axios';
import { createWithEqualityFn } from 'zustand/traditional';

import { api } from '/@/renderer/api';
import { repickServer } from '/@/renderer/auth/address-picker';
import { forgetPassword, getSavedPassword, savePassword, vault } from '/@/renderer/auth/vault';
import { getServerById, useAuthStore } from '/@/renderer/store/auth.store';
import { logger } from '/@/renderer/utils/logger';
import { getServerUrl } from '/@/renderer/utils/normalize-server-url';
import { ServerListItemWithCredential, ServerType } from '/@/shared/types/domain-types';

// Signing in again without asking. A token running out (Navidrome's lasts 24 hours by default), a server
// restarting, an Umbrel proxy page or a dropped connection never signs anyone out any more:
//   - a refused token is renewed with the saved password ("Keep me signed in"), one sign-in at a time per server
//     (Navidrome locks an address out after 5 tries in 20 seconds, and a page fires many requests at once);
//   - with no saved password, the re-login sheet asks for it over the page (features/auth/reauth-sheet.tsx);
//   - the saved password is forgotten only when Navidrome itself says it's wrong (it was changed), or on an
//     explicit Sign out;
//   - anything else (network, 5xx, a web page instead of an answer, a timeout) keeps everything and tries later.

export interface FreshLogin {
    credential: string;
    isAdmin?: boolean;
    ndCredential?: string;
    userId?: string;
    username?: string;
}

export type ReauthReason = 'expired' | 'wrong-password';

export type ReloginResult = 'needs-password' | 'ok' | 'unreachable';

export class LoginError extends Error {
    kind: 'rate-limited' | 'unreachable' | 'wrong-password';

    constructor(kind: LoginError['kind'], message: string) {
        super(message);
        this.kind = kind;
        this.name = 'LoginError';
    }
}

// sign-ins running now, and when each server was last signed in again
const running = new Map<string, Promise<ReloginResult>>();
const lastSignIn = new Map<string, number>();

// ---- the re-login sheet's state (not saved: it's about this moment) ----

interface ReauthState {
    // "Not now" (dismissed) or signed in (not dismissed)
    close: (dismissed?: boolean) => void;
    // when "Not now" was pressed: the sheet doesn't come back by itself for a while
    dismissedAt: number;
    // after signing in, switch to this server (it was picked from the server list)
    makeCurrent: boolean;
    open: (
        serverId: string,
        reason: ReauthReason,
        opts?: { force?: boolean; makeCurrent?: boolean },
    ) => void;
    reason: ReauthReason;
    serverId: null | string;
}

const DISMISS_MS = 10 * 60000;

export const useReauthStore = createWithEqualityFn<ReauthState>()((set, get) => ({
    close: (dismissed = true) =>
        set((state) => ({
            dismissedAt: dismissed ? Date.now() : state.dismissedAt,
            makeCurrent: false,
            serverId: null,
        })),
    dismissedAt: 0,
    makeCurrent: false,
    open: (serverId, reason, opts) => {
        const state = get();
        if (!opts?.force && Date.now() - state.dismissedAt < DISMISS_MS) return;
        if (state.serverId === serverId && state.reason === reason) return;
        set({ makeCurrent: !!opts?.makeCurrent, reason, serverId });
    },
    reason: 'expired',
    serverId: null,
}));

export const askForPassword = (
    serverId: string,
    reason: ReauthReason,
    opts?: { force?: boolean; makeCurrent?: boolean },
) => useReauthStore.getState().open(serverId, reason, opts);

// ---- telling "can't reach it right now" from "the login was refused" ----

const looksLikePage = (data: unknown) =>
    typeof data === 'string' && /^\s*</.test(data) && /<html|<!doctype/i.test(data.slice(0, 500));

// network trouble, a server restarting (5xx, an HTML page from a proxy), a timeout or the login rate limit:
// nothing to do with the login itself, so it's kept and tried again later
export const isTransientError = (error: unknown): boolean => {
    if (!error) return false;
    const e = error as {
        code?: string;
        message?: unknown;
        response?: any;
        sourTransient?: boolean;
    };
    if (e.sourTransient) return true;
    if (error instanceof LoginError) return error.kind !== 'wrong-password';
    if (isAxiosError(error)) {
        if (['ECONNABORTED', 'ERR_NETWORK', 'ETIMEDOUT'].includes(error.code ?? '')) return true;
        const status = error.response?.status ?? 0;
        if (status === 429 || status >= 500) return true;
        if (looksLikePage(error.response?.data)) return true;
        if (!error.response) return true;
    }
    const message = typeof e.message === 'string' ? e.message.toLowerCase() : '';
    if (/network|timed? ?out|failed to fetch|load failed|offline/.test(message)) return true;
    return typeof navigator !== 'undefined' && navigator.onLine === false;
};

// the login itself was refused (401/403, Subsonic error 40, no token at all)
export const isAuthRejection = (error: unknown): boolean => {
    if (!error || isTransientError(error)) return false;
    const e = error as { message?: unknown; response?: { status?: number } };
    const status = e.response?.status;
    if (status === 401 || status === 403) return true;
    const message = typeof e.message === 'string' ? e.message.toLowerCase() : '';
    return /forbidden|unauthori[sz]ed|not authenticated|wrong username or password|error 40\b/.test(
        message,
    );
};

// ---- signing in with a password ----

const credentialFor = (username: string, salt: string, token: string) =>
    `u=${username}&s=${salt}&t=${token}`;

// Navidrome's /auth/login straight away (not through the API client): its answer tells a wrong password (401)
// from the rate limit (429) and from a server that isn't really answering (5xx, a proxy page, no answer)
const navidromeLogin = async (
    base: string,
    username: string,
    password: string,
): Promise<FreshLogin> => {
    let res;
    try {
        res = await axios.post(
            `${base}/auth/login`,
            { password, username },
            { timeout: 12000, validateStatus: () => true },
        );
    } catch (error) {
        throw new LoginError('unreachable', (error as Error).message || 'Network error');
    }
    const data = res.data as Record<string, any> | string | undefined;
    if (res.status === 200 && data && typeof data === 'object' && data.token) {
        return {
            credential: credentialFor(username, data.subsonicSalt, data.subsonicToken),
            isAdmin: data.isAdmin === undefined ? undefined : Boolean(data.isAdmin),
            ndCredential: data.token,
            userId: data.id,
            username: data.username,
        };
    }
    if (res.status === 429) throw new LoginError('rate-limited', 'Too many sign-ins, waiting');
    if ((res.status === 401 || res.status === 403) && !looksLikePage(data)) {
        throw new LoginError('wrong-password', 'Wrong username or password');
    }
    throw new LoginError('unreachable', `The music server answered ${res.status}`);
};

export const loginWithPassword = async (
    server: Pick<ServerListItemWithCredential, 'credential' | 'type' | 'username'>,
    base: string,
    password: string,
    username = server.username,
): Promise<FreshLogin> => {
    if (server.type === ServerType.NAVIDROME) return navidromeLogin(base, username, password);
    try {
        const data = await api.controller.authenticate(
            base,
            { legacy: /(^|&)p=/.test(server.credential || ''), password, username },
            server.type,
        );
        if (!data) throw new LoginError('wrong-password', 'Wrong username or password');
        return data;
    } catch (error) {
        if (error instanceof LoginError) throw error;
        throw isTransientError(error)
            ? new LoginError('unreachable', (error as Error).message)
            : new LoginError('wrong-password', (error as Error).message);
    }
};

// Tauri signs in to Navidrome itself (the password stays in Rust); everything else reads the saved password
const signInWithSaved = async (
    server: ServerListItemWithCredential,
    base: string,
): Promise<FreshLogin | null> => {
    if (server.type === ServerType.NAVIDROME && vault.kind() === 'tauri') {
        let result;
        try {
            result = await vault.ndLogin(server.id, base, server.username);
        } catch (error) {
            const e = error as { message?: string; status?: number };
            const text = `${e.status ?? ''} ${e.message ?? String(error)}`;
            // nothing kept for this server: the Sign in again sheet asks (never "can't reach")
            if (/no-password/.test(text)) return null;
            if (/no-username/.test(text)) {
                const password = await getSavedPassword(server.id);
                return password ? loginWithPassword(server, base, password) : null;
            }
            if (/\b429\b|too many/i.test(text)) throw new LoginError('rate-limited', text);
            if (/\b40[13]\b|invalid|wrong|unauthori[sz]ed/i.test(text)) {
                throw new LoginError('wrong-password', text);
            }
            throw new LoginError('unreachable', text);
        }
        if (result === null) return null;
        if (result) {
            return {
                credential: credentialFor(
                    server.username,
                    result.subsonicSalt,
                    result.subsonicToken,
                ),
                isAdmin: result.isAdmin,
                ndCredential: result.token,
                userId: result.id,
            };
        }
        // an older shell without ndLogin: the saved password below
    }
    const password = await getSavedPassword(server.id);
    if (!password) return null;
    return loginWithPassword(server, base, password);
};

export const applyLogin = (serverId: string, fresh: FreshLogin) => {
    useAuthStore.getState().actions.updateServer(serverId, {
        credential: fresh.credential,
        ...(fresh.ndCredential !== undefined && { ndCredential: fresh.ndCredential }),
        ...(fresh.isAdmin !== undefined && { isAdmin: fresh.isAdmin }),
        ...(fresh.userId && { userId: fresh.userId }),
    });
    lastSignIn.set(serverId, Date.now());
};

// signs in with a password typed just now (the re-login sheet); keeps it when asked to
export const signInAgain = async (
    serverId: string,
    password: string,
    keep: boolean,
): Promise<void> => {
    const server = getServerById(serverId);
    if (!server) throw new LoginError('wrong-password', 'This server is gone');
    let base = getServerUrl(server) || server.url;
    let fresh: FreshLogin;
    try {
        fresh = await loginWithPassword(server, base, password);
    } catch (error) {
        if (!(error instanceof LoginError) || error.kind !== 'unreachable') throw error;
        const other = await repickServer(serverId, true);
        if (!other || other === base) throw error;
        base = other;
        fresh = await loginWithPassword(server, base, password);
    }
    applyLogin(serverId, fresh);
    useAuthStore.getState().actions.updateServer(serverId, { savePassword: keep });
    if (keep) await savePassword(serverId, password);
    else await forgetPassword(serverId);
};

// ---- one quiet sign-in at a time ----

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// the sign-in running for this server, if any (requests wait for it instead of failing in parallel)
export const reloginInFlight = (serverId?: string) =>
    serverId ? running.get(serverId) : undefined;

// true when the server was signed in again moments ago (a late "refused" answer from before doesn't count)
export const justSignedIn = (serverId: string, ms = 10000) =>
    Date.now() - (lastSignIn.get(serverId) ?? 0) < ms;

const relogin = async (serverId: string, ask: boolean): Promise<ReloginResult> => {
    const server = getServerById(serverId);
    if (!server) return 'needs-password';
    let base = getServerUrl(server) || server.url;

    for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
            const fresh = await signInWithSaved(server, base);
            if (!fresh) {
                logger.info('Sign-in needs the password', { serverId });
                if (ask) askForPassword(serverId, 'expired');
                return 'needs-password';
            }
            applyLogin(serverId, fresh);
            logger.info('Signed in again with the saved password', { serverId });
            return 'ok';
        } catch (error) {
            const kind = error instanceof LoginError ? error.kind : 'unreachable';
            if (kind === 'wrong-password') {
                // Navidrome said the saved password is wrong: it was changed, so it's no use any more
                logger.warn('Saved password refused', { serverId });
                await forgetPassword(serverId);
                if (ask) askForPassword(serverId, 'wrong-password', { force: true });
                return 'needs-password';
            }
            if (kind === 'rate-limited') {
                await sleep(6000 * (attempt + 1));
                continue;
            }
            if (attempt === 0) {
                const other = await repickServer(serverId, true);
                if (other && other !== base) {
                    base = other;
                    continue;
                }
            }
            logger.warn('Sign-in again: music server not reachable', {
                error: (error as Error).message,
                serverId,
            });
            return 'unreachable';
        }
    }
    return 'unreachable';
};

// Signs in again quietly with what this device kept. With no saved password (or a wrong one) the re-login
// sheet asks for it (unless ask is false). Calls for the same server share one sign-in.
export const reloginServer = (
    serverId: string,
    opts?: { ask?: boolean },
): Promise<ReloginResult> => {
    const now = running.get(serverId);
    if (now) return now;
    const job = relogin(serverId, opts?.ask !== false).finally(() => running.delete(serverId));
    running.set(serverId, job);
    return job;
};

// The music server refused the login it has (a token that ran out, a changed password): sign in again
// quietly, or ask. Never signs anyone out. Ignored for a few seconds after a fresh sign-in (answers to
// requests sent before it still say "refused").
export const credentialRejected = (serverId: string | undefined) => {
    if (!serverId || justSignedIn(serverId)) return;
    reloginServer(serverId).catch(() => undefined);
};
