import { useEffect, useMemo } from 'react';
import { Navigate, Outlet } from 'react-router';
import { shallow } from 'zustand/shallow';

import { reloginServer } from '/@/renderer/auth/relogin';
import { normalizeServerUrl } from '/@/renderer/features/action-required/utils/server-lock';
import { isServerLock } from '/@/renderer/features/action-required/utils/window-properties';
import { ReauthSheet } from '/@/renderer/features/auth/reauth-sheet';
import { AppRoute } from '/@/renderer/router/routes';
import { useAuthStore, useAuthStoreActions } from '/@/renderer/store';
import { ServerType } from '/@/shared/types/domain-types';

export const AppOutlet = () => {
    const currentServer = useAuthStore(
        (state) =>
            state.currentServer
                ? {
                      credential: state.currentServer.credential,
                      id: state.currentServer.id,
                      ndCredential: state.currentServer.ndCredential,
                      type: state.currentServer.type,
                      url: state.currentServer.url,
                  }
                : null,
        shallow,
    );
    const { setCurrentServer, updateServer } = useAuthStoreActions();

    const hasServerLockMismatch = useMemo(() => {
        if (!isServerLock() || !currentServer || !window.SERVER_URL) {
            return false;
        }

        const configuredUrl = normalizeServerUrl(window.SERVER_URL);
        const persistedUrl = normalizeServerUrl(currentServer.url);

        return configuredUrl !== persistedUrl;
    }, [currentServer]);

    const hasMissingCredentials = Boolean(
        currentServer &&
        (!currentServer.credential ||
            (currentServer.type === ServerType.NAVIDROME && !currentServer.ndCredential)),
    );

    useEffect(() => {
        if (hasServerLockMismatch && currentServer && window.SERVER_URL) {
            updateServer(currentServer.id, {
                url: normalizeServerUrl(window.SERVER_URL),
            });
            setCurrentServer(null);
        }
    }, [currentServer, hasServerLockMismatch, setCurrentServer, updateServer]);

    // (0.17) A login without its token (an older version wiped it, or Navidrome's ran out) stays selected:
    // sign in again quietly with the saved password, or the re-login sheet asks over the page
    useEffect(() => {
        if (hasMissingCredentials && currentServer?.id) {
            reloginServer(currentServer.id).catch(() => undefined);
        }
    }, [currentServer?.id, hasMissingCredentials]);

    if (!currentServer || hasServerLockMismatch) {
        return <Navigate replace to={AppRoute.ACTION_REQUIRED} />;
    }

    return (
        <>
            <Outlet />
            <ReauthSheet />
        </>
    );
};
