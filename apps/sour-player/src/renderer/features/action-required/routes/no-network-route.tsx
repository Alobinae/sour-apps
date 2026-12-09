import { closeAllModals, openModal } from '@mantine/modals';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { addressRank, repickServer, uniqueAddresses } from '/@/renderer/auth/address-picker';
import { PageHeader } from '/@/renderer/components/page-header/page-header';
import styles from '/@/renderer/features/auth/auth-sail.module.css';
import { EditServerForm } from '/@/renderer/features/servers/components/edit-server-form';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { phoneOffline } from '/@/renderer/features/sour/mobile/offline';
import { usePhoneStore } from '/@/renderer/features/sour/mobile/phone-store';
import { AppRoute } from '/@/renderer/router/routes';
import { useAuthStore } from '/@/renderer/store/auth.store';
import { Icon } from '/@/shared/components/icon/icon';

const shown = (url: string) => url.replace(/^https?:\/\//i, '');

// tries again by itself: soon at first, then every half minute
const retryDelay = (tries: number) => Math.min(30000, 5000 + tries * 5000);

// (0.17) The music server didn't answer at any of its addresses. You stay signed in and nothing is lost: this
// screen keeps asking every address (and right away when the network or the app comes back), and goes back
// to where you were as soon as one answers. On a phone with songs saved for offline, Downloads opens from here
// without the server (worksWithoutServer in use-server-authenticated.ts).
const NoNetworkRoute = () => {
    const navigate = useNavigate();
    const server = useAuthStore((state) => state.currentServer);
    const saved = usePhoneStore((state) => Object.keys(state.offline).length);
    const [checking, setChecking] = useState(false);
    const [tries, setTries] = useState(0);
    const busy = useRef(false);
    const serverId = server?.id;

    const check = useCallback(async () => {
        if (busy.current) return;
        if (!serverId) {
            navigate(AppRoute.ACTION_REQUIRED, { replace: true });
            return;
        }
        busy.current = true;
        setChecking(true);
        const found = await repickServer(serverId, true).catch(() => null);
        busy.current = false;
        setChecking(false);
        setTries((n) => n + 1);
        // the login check runs again there
        if (found) navigate(AppRoute.HOME, { replace: true });
    }, [navigate, serverId]);

    useEffect(() => {
        const timer = window.setTimeout(check, retryDelay(tries));
        const onVisible = () => document.visibilityState === 'visible' && check();
        window.addEventListener('online', check);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener('online', check);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [check, tries]);

    const addresses = server ? uniqueAddresses([server.url, ...(server.addresses ?? [])]) : [];
    const hasTailscale = addresses.some((a) => addressRank(a) === 1);

    const editServer = () => {
        if (!server) return;
        openModal({
            children: (
                <EditServerForm
                    isUpdate
                    onCancel={closeAllModals}
                    password={null}
                    server={server}
                />
            ),
            size: 'sm',
            title: 'Edit server',
        });
    };

    return (
        <AnimatedPage>
            <PageHeader />
            <div className={`${styles.tokens} ${styles.reach}`}>
                <div className={styles.reachCard}>
                    <div className={styles.badge}>
                        <Icon icon="wifiOff" size="lg" />
                    </div>
                    <h2 className={styles.title}>{"Can't reach your music server"}</h2>
                    <p className={styles.text}>
                        {server ? `${server.name} didn't answer. ` : ''}
                        {
                            "You're still signed in. Sour Player keeps trying by itself and opens where you left off as soon as it answers."
                        }
                        {hasTailscale
                            ? ' Away from home? Turn Tailscale on.'
                            : ' Away from home? Add your Tailscale address to the server.'}
                    </p>
                    {/* (0.17) phones: the saved songs, high up where the floating bars never cover it */}
                    {saved > 0 && phoneOffline() && (
                        <div className={styles.downloads}>
                            <p className={styles.text}>
                                {saved === 1
                                    ? 'The song you saved on this phone plays without it.'
                                    : `The ${saved} songs you saved on this phone play without it.`}
                            </p>
                            <button
                                className={styles.primary}
                                onClick={() => navigate(AppRoute.PHONE_OFFLINE)}
                                type="button"
                            >
                                <Icon icon="download" />
                                Play your downloads
                            </button>
                        </div>
                    )}
                    {addresses.length > 0 && (
                        <ul aria-label="Addresses tried" className={styles.addresses}>
                            {addresses.map((a) => (
                                <li className={styles.address} key={a}>
                                    {shown(a)}
                                </li>
                            ))}
                        </ul>
                    )}
                    <div className={styles.actions}>
                        <button className={styles.secondary} onClick={editServer} type="button">
                            <Icon icon="edit" />
                            Addresses
                        </button>
                        <button
                            className={styles.primary}
                            disabled={checking}
                            onClick={check}
                            type="button"
                        >
                            <Icon animate={checking ? 'spin' : undefined} icon="refresh" />
                            {checking ? 'Trying…' : 'Try again'}
                        </button>
                    </div>
                    {tries > 0 && !checking && (
                        <p className={styles.status}>
                            Tried {tries} {tries === 1 ? 'time' : 'times'} so far
                        </p>
                    )}
                </div>
            </div>
        </AnimatedPage>
    );
};

const NoNetworkRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <NoNetworkRoute />
        </PageErrorBoundary>
    );
};

export default NoNetworkRouteWithBoundary;
