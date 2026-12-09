import type { SetActivity } from '@xhayper/discord-rpc';

// @xhayper/discord-rpc's SetActivity (what the page builds, use-discord-rpc.ts) in Discord's own words, the
// way that library's ClientUser.setActivity sends it. The Rust side (src-tauri/src/discord.rs) passes it on.
const STREAMING = 1;

const time = (value?: Date | number) =>
    value instanceof Date ? value.getTime() : typeof value === 'number' ? value : undefined;

export const toDiscordActivity = (activity: SetActivity): Record<string, unknown> => {
    const out: Record<string, unknown> = {
        created_at: Date.now(),
        instance: !!activity.instance,
        name: activity.name,
        type: activity.type ?? 0,
    };
    if (activity.type === STREAMING && activity.url) {
        out.url = activity.url;
    }
    if (activity.details) {
        out.details = activity.details;
    }
    if (activity.state) {
        out.state = activity.state;
    }
    if (activity.detailsUrl) {
        out.details_url = activity.detailsUrl;
    }
    if (activity.stateUrl) {
        out.state_url = activity.stateUrl;
    }
    const start = time(activity.startTimestamp);
    const end = time(activity.endTimestamp);
    if (start !== undefined || end !== undefined) {
        out.timestamps = { end, start };
    }
    const assets: Record<string, string> = {};
    if (activity.largeImageKey) {
        assets.large_image = activity.largeImageKey;
    }
    if (activity.smallImageKey) {
        assets.small_image = activity.smallImageKey;
    }
    if (activity.largeImageText) {
        assets.large_text = activity.largeImageText;
    }
    if (activity.smallImageText) {
        assets.small_text = activity.smallImageText;
    }
    if (activity.largeImageUrl) {
        assets.large_url = activity.largeImageUrl;
    }
    if (activity.smallImageUrl) {
        assets.small_url = activity.smallImageUrl;
    }
    if (Object.keys(assets).length) {
        out.assets = assets;
    }
    if (activity.statusDisplayType !== undefined) {
        out.status_display_type = activity.statusDisplayType;
    }
    if (activity.partyId || activity.partySize || activity.partyMax) {
        const party: Record<string, unknown> = {};
        if (activity.partyId) {
            party.id = activity.partyId;
        }
        if (activity.partySize !== undefined && activity.partyMax !== undefined) {
            party.size = [activity.partySize, activity.partyMax];
        }
        out.party = party;
    }
    if (activity.buttons?.length) {
        out.buttons = activity.buttons.map((b) => ({ label: b.label, url: b.url }));
    }
    return out;
};
