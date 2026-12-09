import {
    type Me,
    type ProfileCustom,
    type SourProfile,
} from '/@/renderer/features/sour/api/sour-api';
import {
    type LookDraft,
    type LookItem,
    type LookSlot,
} from '/@/renderer/features/sour/shop/shop-api';

// Everything Edit profile changes before Save: the profile's fields, its looks and its Game Style.
export interface Draft extends Pick<
    SourProfile,
    'away' | 'bio' | 'color' | 'custom' | 'name' | 'status'
> {
    looks: LookDraft;
    style: null | string;
}

// what every section of the editor gets
export interface EditorKit {
    busy: boolean;
    draft: Draft;
    helping: boolean;
    // the looks they may pick (all of them on Hermes Music 3.18+, else what they bought)
    looks: LookItem[];
    // false: looks can't be changed here (a friend's profile on an older Hermes Music)
    looksOpen: boolean;
    // who signs the changes (an admin helping a friend signs with their own key)
    me: Me | null;
    profile: SourProfile;
    refresh: () => void;
    setBusy: (busy: boolean) => void;
    setC: (changes: Partial<ProfileCustom>) => void;
    setDraft: (change: (draft: Draft) => Draft) => void;
    setLook: (slot: LookSlot, id: null | string) => void;
}

// the profile as it would look with the draft saved (for the previews)
export const withDraft = (profile: SourProfile, draft: Draft): SourProfile => ({
    ...profile,
    away: draft.away,
    bio: draft.bio,
    color: draft.color,
    custom: draft.custom,
    decoration: draft.looks.decoration,
    looks: {
        banner: draft.looks.banner ?? undefined,
        bubble: draft.looks.bubble ?? undefined,
        effect: draft.looks.effect ?? undefined,
        frame: draft.looks.frame ?? undefined,
        nameStyle: draft.looks.nameStyle ?? undefined,
        sidebar: draft.looks.sidebar ?? undefined,
    },
    name: draft.name,
    status: draft.status,
    style: draft.style,
});
