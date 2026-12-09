import { useQuery } from '@tanstack/react-query';

import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { type SourProfile } from '/@/renderer/features/sour/api/sour-api';

// The Shop and the looks (0.17, Hermes Music 3.18+). Every look (decorations, frames, name styles, banners,
// entrances, chat bubbles, sidebars) is free and picked in Edit profile; points buy Game Styles only.
// An older Hermes Music still sells looks: Edit profile then only lists what was bought, and the Shop asks
// for an update.

export type LookSlot =
    | 'banner'
    | 'bubble'
    | 'decoration'
    | 'effect'
    | 'frame'
    | 'nameStyle'
    | 'sidebar';
export const LOOK_SLOTS: LookSlot[] = [
    'decoration',
    'frame',
    'nameStyle',
    'banner',
    'effect',
    'bubble',
    'sidebar',
];
export type LookDraft = Record<LookSlot, null | string>;

export interface LookItem {
    custom: boolean;
    // the party hat: only accounts from before Sour Player 0.10
    early: boolean;
    id: string;
    name: string;
    season: null | string;
    slot: LookSlot;
    v: number;
}

export interface StyleItem {
    about: string;
    id: string;
    name: string;
    now: number;
    price: number;
    v: number;
}

export interface StyleShop {
    cap: number;
    dropped: string[];
    featured: string[];
    items: StyleItem[];
    sale: null | string;
}

// what Hermes Music says to update to (it tells Sour Player through looksFree / shopVersion on your profile)
export const HERMES_FOR_SHOP = '3.18';
export const UPDATE_HERMES = `Update Hermes Music to ${HERMES_FOR_SHOP} or newer for this (in Umbrel: App Store → Hermes Music → Update).`;

export const PARTY_HAT: LookItem = {
    custom: false,
    early: true,
    id: 'party-hat',
    name: 'Party hat',
    season: null,
    slot: 'decoration',
    v: 0,
};

export const shopPost = async <T = Record<string, unknown>>(
    url: string,
    path: string,
    body: Record<string, unknown>,
): Promise<T> => {
    const res = await fetch(`${url}/api/shop/${path}`, {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `Hermes Music returned ${res.status}`);
    return json as T;
};

// the looks someone can pick from. A newer Hermes Music lists every look; an older one only sells them, so
// its shop list is used and Edit profile keeps to what they bought.
export const useLooks = () => {
    const url = useHermesUrl();
    return useQuery({
        enabled: !!url,
        queryFn: async (): Promise<{ free: boolean; items: LookItem[] }> => {
            const res = await fetch(`${url}/api/shop/looks`);
            if (res.ok) {
                const json = (await res.json()) as { items?: LookItem[] };
                if (Array.isArray(json.items)) return { free: true, items: json.items };
            }
            const old = await fetch(`${url}/api/shop`);
            if (!old.ok) throw new Error(`Hermes Music returned ${old.status}`);
            const json = (await old.json()) as { items?: Omit<LookItem, 'early'>[] };
            return {
                free: false,
                items: [...(json.items ?? []).map((i) => ({ ...i, early: false })), PARTY_HAT],
            };
        },
        queryKey: ['sour-looks', url],
        staleTime: 5 * 60000,
    });
};

// the looks this profile may wear: all of them (the party hat for accounts from before 0.10), or on an
// older Hermes Music only what they bought
export const looksFor = (
    items: LookItem[],
    profile?: null | Pick<SourProfile, 'looksFree' | 'owned' | 'partyHat'>,
) => {
    const owned = new Set(profile?.owned ?? []);
    return items.filter((i) =>
        i.id === PARTY_HAT.id ? !!profile?.partyHat : profile?.looksFree || owned.has(i.id),
    );
};

// Game Styles for sale (null: an older Hermes Music without them)
export const useStyleShop = () => {
    const url = useHermesUrl();
    return useQuery({
        enabled: !!url,
        queryFn: async (): Promise<null | StyleShop> => {
            const res = await fetch(`${url}/api/shop/styles`);
            if (res.status === 404) return null;
            if (!res.ok) throw new Error(`Hermes Music returned ${res.status}`);
            const json = (await res.json()) as Partial<StyleShop>;
            return Array.isArray(json.items)
                ? {
                      cap: json.cap ?? 300,
                      dropped: json.dropped ?? [],
                      featured: json.featured ?? [],
                      items: json.items,
                      sale: json.sale ?? null,
                  }
                : null;
        },
        queryKey: ['sour-styles', url],
        staleTime: 5 * 60000,
    });
};

// the looks a profile wears now, as Edit profile's draft
export const looksOf = (profile: Pick<SourProfile, 'decoration' | 'looks'>): LookDraft => ({
    banner: profile.looks?.banner || null,
    bubble: profile.looks?.bubble || null,
    decoration: profile.decoration || null,
    effect: profile.looks?.effect || null,
    frame: profile.looks?.frame || null,
    nameStyle: profile.looks?.nameStyle || null,
    sidebar: profile.looks?.sidebar || null,
});
