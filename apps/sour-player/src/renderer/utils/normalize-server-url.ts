import { ServerListItem } from '/@/shared/types/domain-types';

export const normalizeServerUrl = (url: string) => {
    const trimmed = url.trim();
    // Remove trailing slash
    return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
};

// (0.17) `url` is the address that works right now: the address picker (src/renderer/auth/address-picker.ts)
// switches it between home, Tailscale and the other addresses the server answered at, so streams, pictures
// and the API all follow. The public address (`remoteUrl`) is only for things other people open, like
// shared links (forceRemoteUrl).
export const getServerUrl = (
    server: null | ServerListItem | undefined,
    forceRemoteUrl?: boolean,
): string | undefined => {
    if (!server) {
        return undefined;
    }

    if (forceRemoteUrl && server.remoteUrl) {
        return server.remoteUrl;
    }

    return server.url;
};
