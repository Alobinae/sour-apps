import { forgetSession } from '/@/renderer/auth/restore';
import { useAuthStore } from '/@/renderer/store/auth.store';

// Signing out on purpose (and removing a server) are the only ways a login leaves this device: the page's
// copy, the vault's copy and the saved password all go. Nothing else signs anyone out (see relogin.ts).
export const signOut = async (serverId: string) => {
    useAuthStore.getState().actions.logout();
    await forgetSession(serverId);
};

export const removeServer = async (serverId: string) => {
    useAuthStore.getState().actions.deleteServer(serverId);
    await forgetSession(serverId);
};
