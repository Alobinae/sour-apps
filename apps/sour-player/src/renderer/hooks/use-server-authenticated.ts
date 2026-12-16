import debounce from 'lodash/debounce';
import isEqual from 'lodash/isEqual';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { api } from '/@/renderer/api';
import { controller } from '/@/renderer/api/controller';
import { repickServer } from '/@/renderer/auth/address-picker';
import {
    isAuthRejection,
    reloginInFlight,
    reloginServer,
    useReauthStore,
} from '/@/renderer/auth/relogin';
import { AppRoute } from '/@/renderer/router/routes';
import { getServerById, useAuthStoreActions, useCurrentServerId } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { AuthState } from '/@/shared/types/types';

const MIN_AUTH_DELAY_MS = 1000;
// waits between tries when the server doesn't answer (each try also asks the server's other addresses)
const RETRY_DELAYS_MS = [800, 2500];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// (0.17) Pages that work without the music server: Downloads (the songs saved on the phone play without it).
// They show while the login is checked, and stay when the server can't be reached; leaving them then goes to
// the "can't reach" screen.
export const worksWithoutServer = (pathname: string) =>
    pathname === AppRoute.PHONE_OFFLINE || pathname.startsWith(`${AppRoute.PHONE_OFFLINE}/`);

type Server = NonNullable<ReturnType<typeof getServerById>>;

// Checks the saved login when the app starts or the server changes.
// (0.17) It never signs anyone out:
//   - a refused login is signed in again quietly with the saved password, or the re-login sheet asks over the
//     page (src/renderer/auth/relogin.ts);
//   - a server that doesn't answer (or answers with a web page, a 5xx...) is asked again at all its addresses,
//     then the "can't reach" screen keeps trying by itself, with everything kept (Downloads stays open:
//     worksWithoutServer).
export const useServerAuthenticated = () => {
    const priorServerId = useRef<string | undefined>(undefined);
    const serverId = useCurrentServerId();
    const [ready, setReady] = useState(AuthState.LOADING);
    // the server didn't answer while a page that works without it was open
    const [unreachable, setUnreachable] = useState(false);
    const navigate = useNavigate();
    const navigateRef = useRef(navigate);
    const { pathname } = useLocation();
    const pathnameRef = useRef(pathname);

    const { updateServer } = useAuthStoreActions();

    useEffect(() => {
        navigateRef.current = navigate;
        pathnameRef.current = pathname;
    }, [navigate, pathname]);

    // left Downloads while the server still can't be reached: the "can't reach" screen (it keeps trying)
    const leftOffline = unreachable && !worksWithoutServer(pathname);
    useEffect(() => {
        if (leftOffline) navigateRef.current(AppRoute.NO_NETWORK, { replace: true });
    }, [leftOffline]);

    const refreshServerInfo = useCallback(
        async (server: Server) => {
            try {
                const serverInfo = await controller.getServerInfo({
                    apiClientProps: { serverId: server.id },
                });
                if (serverInfo && serverInfo.id === server.id) {
                    const { features, version } = serverInfo;
                    const current = getServerById(server.id);
                    if (
                        current &&
                        (version !== current.version || !isEqual(features, current.features))
                    ) {
                        updateServer(server.id, { features, version });
                    }
                }
            } catch (serverInfoError) {
                // Log but don't fail authentication if server info fetch fails
                logger.warn('Server info fetch failed after auth', {
                    action: 'server_info_fetch_failed',
                    error: (serverInfoError as Error).message,
                    serverId: server.id,
                    serverName: server.name,
                });
            }
        },
        [updateServer],
    );

    const authenticateServer = useCallback(
        async (server: Server) => {
            const authStartTime = Date.now();
            setReady(AuthState.LOADING);
            setUnreachable(false);

            const checkLogin = () => {
                const now = getServerById(server.id) ?? server;
                // Use userId if available, otherwise fall back to username (for Subsonic/Navidrome)
                const userId = now.userId || now.username;
                if (!userId) throw new Error('Not authenticated');
                return api.controller.getUserInfo({
                    apiClientProps: { serverId: server.id },
                    query: { id: userId, username: now.username },
                });
            };

            const done = async () => {
                const remainingDelay = Math.max(
                    0,
                    MIN_AUTH_DELAY_MS - (Date.now() - authStartTime),
                );
                if (remainingDelay > 0) await sleep(remainingDelay);
                setReady(AuthState.VALID);
            };

            logger.info('Authenticating server', {
                method: 'getUserInfo',
                serverId: server.id,
                serverName: server.name,
                serverType: server.type,
            });

            let lastError: unknown = null;
            for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
                try {
                    const userInfo = await checkLogin();
                    if (!userInfo) throw new Error('Failed to get user info');
                    updateServer(server.id, { isAdmin: userInfo.isAdmin });
                    await refreshServerInfo(server);
                    logger.info('Server authentication successful', {
                        isAdmin: userInfo.isAdmin,
                        method: 'getUserInfo',
                        serverId: server.id,
                        serverName: server.name,
                        serverType: server.type,
                        userId: userInfo.id,
                    });
                    await done();
                    return;
                } catch (error) {
                    lastError = error;
                }

                // a sign-in the API started by itself (Subsonic said the login is wrong): wait for it
                const signingIn = reloginInFlight(server.id);
                if (signingIn && (await signingIn) === 'ok') continue;
                if (useReauthStore.getState().serverId === server.id) {
                    // the re-login sheet is open over the app; nothing is signed out
                    await done();
                    return;
                }

                if (isAuthRejection(lastError)) {
                    // the login was refused: sign in again quietly, or ask over the page
                    const result = await reloginServer(server.id);
                    if (result === 'needs-password') {
                        // the re-login sheet is open over the app; nothing is signed out
                        await done();
                        return;
                    }
                    if (result === 'ok') continue;
                } else if (attempt < RETRY_DELAYS_MS.length) {
                    // the server doesn't answer here: try its other addresses, then again
                    logger.warn('Server authentication failed', {
                        action: 'retry',
                        attempt: attempt + 1,
                        error: (lastError as Error)?.message,
                        serverId: server.id,
                    });
                    const other = await repickServer(server.id, true);
                    if (!other) await sleep(RETRY_DELAYS_MS[attempt]);
                }
            }

            // Still nothing: the "can't reach" screen keeps trying by itself. Everything stays saved.
            logger.error('Server authentication failed', {
                action: 'unreachable',
                error: (lastError as Error)?.message,
                serverId: server.id,
                serverName: server.name,
                serverType: server.type,
            });
            setReady(AuthState.INVALID);
            if (worksWithoutServer(pathnameRef.current)) setUnreachable(true);
            else navigateRef.current(AppRoute.NO_NETWORK, { replace: true });
        },
        [refreshServerInfo, updateServer],
    );

    // (0.17) Downloads open while the server can't be reached: keep asking by itself (as the "can't reach"
    // screen does: soon at first, then every half minute, and right away when the network or the app comes
    // back). Once it answers, the login is checked as usual and Downloads stays open.
    const [retries, setRetries] = useState(0);
    const retrying = useRef(false);
    useEffect(() => {
        if (!unreachable || !serverId) return undefined;
        let alive = true;
        const tryAgain = async () => {
            if (retrying.current) return;
            retrying.current = true;
            const found = await repickServer(serverId, true).catch(() => null);
            retrying.current = false;
            if (!alive) return;
            const server = getServerById(serverId);
            if (found && server) {
                setRetries(0); // a later outage starts again with short waits
                authenticateServer(server).catch(console.error);
            } else setRetries((n) => n + 1);
        };
        const timer = window.setTimeout(tryAgain, Math.min(30000, 5000 + retries * 5000));
        const onVisible = () => {
            if (document.visibilityState === 'visible') tryAgain();
        };
        window.addEventListener('online', tryAgain);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            alive = false;
            window.clearTimeout(timer);
            window.removeEventListener('online', tryAgain);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [authenticateServer, retries, serverId, unreachable]);

    const debouncedAuth = useMemo(
        () =>
            debounce((server: Server) => {
                authenticateServer(server).catch(console.error);
            }, 300),
        [authenticateServer],
    );

    useEffect(() => {
        if (!serverId) {
            logger.info('Server authentication invalid', {
                reason: 'No server selected',
            });
            setReady(AuthState.INVALID);
            return;
        }

        if (priorServerId.current !== serverId) {
            const server = getServerById(serverId);
            priorServerId.current = serverId;

            if (!server) {
                logger.error('Server authentication error', {
                    reason: 'Server not found in store',
                    serverId,
                });
                setReady(AuthState.INVALID);
                return;
            }

            setReady(AuthState.LOADING);
            debouncedAuth(server);
        }
        return () => {
            debouncedAuth.cancel();
        };
    }, [debouncedAuth, serverId]);

    // (nothing of the app shows for the moment before the "can't reach" screen)
    return leftOffline ? AuthState.LOADING : ready;
};
