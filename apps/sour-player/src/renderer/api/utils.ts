import { credentialRejected } from '/@/renderer/auth/relogin';
import { useAuthStore } from '/@/renderer/store';
import { ServerListItem } from '/@/shared/types/types';

// (0.17) The music server refused the login. This used to delete the saved password and sign out; now it
// never does: the app signs in again quietly with the saved password, or the re-login sheet asks for it over
// the page (src/renderer/auth/relogin.ts). The saved password is forgotten only when the server says it's
// wrong, or on an explicit Sign out.
export const authenticationFailure = (currentServer: null | ServerListItem, message?: string) => {
    const serverId = currentServer?.id ?? useAuthStore.getState().currentServer?.id;
    if (message) console.warn(`music server refused the login: ${message}`);
    credentialRejected(serverId);
};
