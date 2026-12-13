import { useNavigate } from 'react-router';

import { askForPassword, reloginServer } from '/@/renderer/auth/relogin';
import styles from '/@/renderer/features/action-required/components/server-required.module.css';
import { isServerLock } from '/@/renderer/features/action-required/utils/window-properties';
import { ReauthSheet } from '/@/renderer/features/auth/reauth-sheet';
import JellyfinLogo from '/@/renderer/features/servers/assets/jellyfin.png';
import NavidromeLogo from '/@/renderer/features/servers/assets/navidrome.png';
import OpenSubsonicLogo from '/@/renderer/features/servers/assets/opensubsonic.png';
import { AddServerForm } from '/@/renderer/features/servers/components/add-server-form';
import { AppRoute } from '/@/renderer/router/routes';
import {
    getServerById,
    useAuthStoreActions,
    useCurrentServer,
    useServerList,
} from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Divider } from '/@/shared/components/divider/divider';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import {
    ServerListItem,
    ServerListItemWithCredential,
    ServerType,
} from '/@/shared/types/domain-types';

export const ServerRequired = () => {
    const serverList = useServerList();

    if (Object.keys(serverList).length > 0) {
        return (
            <ScrollArea>
                <Stack className={styles.list}>
                    <ServerSelector />
                    {!isServerLock() && (
                        <>
                            <Divider my="lg" />
                            <AddServerForm onCancel={null} />
                        </>
                    )}
                </Stack>
                <ReauthSheet />
            </ScrollArea>
        );
    }

    return <AddServerForm onCancel={null} />;
};

function ServerSelector() {
    const navigate = useNavigate();
    const serverList = useServerList();
    const currentServer = useCurrentServer();
    const { setCurrentServer } = useAuthStoreActions();

    const handleSetCurrentServer = (server: ServerListItemWithCredential) => {
        navigate(AppRoute.HOME);
        setCurrentServer(server);
    };

    // (0.17) a server whose login ran out: sign in quietly with the saved password; without one, the
    // re-login sheet asks (username kept; the password is kept from then on)
    const handleCredentialsModal = async (server: ServerListItem) => {
        const result = await reloginServer(server.id, { ask: false });
        const fresh = getServerById(server.id);
        if (result === 'ok' && fresh) return handleSetCurrentServer(fresh);
        if (result === 'unreachable' && fresh?.credential) return handleSetCurrentServer(fresh);
        return askForPassword(server.id, 'expired', { force: true, makeCurrent: true });
    };

    return (
        <>
            {Object.keys(serverList).map((serverId) => {
                const server = serverList[serverId];
                const isNavidromeExpired =
                    server.type === ServerType.NAVIDROME && !server.ndCredential;
                const isJellyfinExpired = server.type === ServerType.JELLYFIN && !server.credential;
                const isSubsonicExpired = server.type === ServerType.SUBSONIC && !server.credential;
                const isSessionExpired =
                    isNavidromeExpired || isJellyfinExpired || isSubsonicExpired;

                const logo =
                    server.type === ServerType.NAVIDROME
                        ? NavidromeLogo
                        : server.type === ServerType.JELLYFIN
                          ? JellyfinLogo
                          : OpenSubsonicLogo;

                return (
                    <Button
                        classNames={{
                            label: styles.serverButtonLabel,
                            root: styles.serverButton,
                        }}
                        key={`server-${server.id}`}
                        onClick={() => {
                            if (!isSessionExpired) return handleSetCurrentServer(server);
                            return handleCredentialsModal(server);
                        }}
                        size="lg"
                        variant={
                            server.id === currentServer?.id && !isSessionExpired
                                ? 'filled'
                                : 'default'
                        }
                    >
                        <Group className={styles.serverRow} justify="space-between">
                            <Group>
                                <img alt="" className={styles.serverLogo} src={logo} />
                                <Text fw={600} size="lg">
                                    {server.name}
                                </Text>
                            </Group>
                            {isSessionExpired ? <Icon icon="lock" /> : <Icon icon="arrowRight" />}
                        </Group>
                    </Button>
                );
            })}
        </>
    );
}
