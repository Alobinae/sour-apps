import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { type CSSProperties, useState } from 'react';

import styles from './edit-profile.module.css';

import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import {
    bannerUrl,
    type Me,
    type ProfileCustom,
    sourApi,
    type SourProfile,
} from '/@/renderer/features/sour/api/sour-api';
import { ProfileAvatar, ProfileName } from '/@/renderer/features/sour/components/profile-bits';
import { ProfileView } from '/@/renderer/features/sour/components/profile-view';
import {
    bannerClass,
    bannerStyle,
    bubbleClass,
    ProfileEntrance,
} from '/@/renderer/features/sour/components/shop-looks';
import {
    type Draft,
    type EditorKit,
    withDraft,
} from '/@/renderer/features/sour/edit-profile/editor-types';
import {
    AvatarSection,
    ColoursSection,
    EffectsSection,
    NameSection,
    PerksSection,
    PhotoSection,
} from '/@/renderer/features/sour/edit-profile/look-sections';
import {
    AboutSection,
    AccountSection,
    MusicSection,
    PrivacySection,
} from '/@/renderer/features/sour/edit-profile/more-sections';
import { SailIcon } from '/@/renderer/features/sour/shop/sail-icon';
import {
    LOOK_SLOTS,
    looksFor,
    looksOf,
    shopPost,
    useLooks,
} from '/@/renderer/features/sour/shop/shop-api';
import { useMyProfile, useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { Button } from '/@/shared/components/button/button';
import { type AppIconSelection } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

type SectionId =
    | 'about'
    | 'account'
    | 'avatar'
    | 'colours'
    | 'effects'
    | 'extras'
    | 'music'
    | 'name'
    | 'photo'
    | 'privacy';

const SECTIONS: { icon: AppIconSelection; id: SectionId; label: string; pixel: string }[] = [
    { icon: 'image', id: 'photo', label: 'Photo & banner', pixel: 'theme' },
    { icon: 'edit', id: 'name', label: 'Name', pixel: 'rename' },
    { icon: 'crown', id: 'avatar', label: 'Avatar extras', pixel: 'achievement' },
    { icon: 'sparkles', id: 'effects', label: 'Effects', pixel: 'beats' },
    { icon: 'palette', id: 'colours', label: 'Colours & layout', pixel: 'color' },
    { icon: 'user', id: 'about', label: 'About me', pixel: 'about' },
    { icon: 'itemSong', id: 'music', label: 'Music', pixel: 'music' },
    { icon: 'lock', id: 'privacy', label: 'Privacy', pixel: 'privacy' },
    { icon: 'settings', id: 'account', label: 'Account', pixel: 'settings' },
    { icon: 'star', id: 'extras', label: 'Only you', pixel: 'about_fill' },
];

const draftOf = (profile: SourProfile): Draft => ({
    away: profile.away || '',
    bio: profile.bio,
    color: profile.color,
    custom: profile.custom || {},
    looks: looksOf(profile),
    name: profile.name,
    status: profile.status,
    style: profile.style ?? null,
});

// The top of the profile with the draft on it: banner, picture, name, a chat bubble. The entrance plays
// when it changes (or with "Play the entrance").
const PreviewCard = ({ profile }: { profile: SourProfile }) => {
    const url = useHermesUrl();
    const [replay, setReplay] = useState(0);
    const c = profile.custom || {};
    const accent = c.theme?.accent || profile.color || '#60a5fa';
    const pattern = profile.looks?.banner;
    const picture = pattern ? null : bannerUrl(url, profile);
    const pos = c.bannerPos || { x: 50, y: 50, zoom: 100 };
    const banner: CSSProperties = pattern
        ? (bannerStyle(pattern) ?? {})
        : picture
          ? {
                backgroundImage: `url("${picture}")`,
                backgroundPosition: `${pos.x}% ${pos.y}%`,
                backgroundSize: `${pos.zoom}%`,
            }
          : {
                backgroundImage: `linear-gradient(135deg, ${(c.gradient?.length ? c.gradient : [accent, 'rgb(20 20 30)']).join(', ')})`,
            };
    const effect = profile.looks?.effect;
    return (
        <div className={styles.card} style={{ background: c.theme?.card || undefined }}>
            <ProfileEntrance effect={effect} key={`${effect}-${replay}`} />
            <div
                className={clsx(styles.cardBanner, pattern && bannerClass(pattern))}
                style={banner}
            >
                {c.header && <span className={styles.cardHeader}>{c.header}</span>}
                {(c.stickers || []).map((s, i) => (
                    <span
                        className={styles.cardSticker}
                        key={`${s.emoji}-${i}`}
                        style={{ left: `${s.x}%`, top: `${s.y}%` }}
                    >
                        {s.emoji}
                    </span>
                ))}
            </div>
            <div className={styles.cardHead}>
                <span className={styles.cardAvatar}>
                    <ProfileAvatar profile={profile} size={72} />
                </span>
                <div className={styles.cardText}>
                    <ProfileName profile={profile} size={20} />
                    {profile.status && (
                        <Text isMuted size="xs" truncate>
                            {profile.status}
                        </Text>
                    )}
                </div>
            </div>
            <div className={styles.cardFoot}>
                <span className={clsx(styles.cardBubble, bubbleClass(profile.looks?.bubble))}>
                    hey, what are we listening to?
                </span>
                {effect && (
                    <Button
                        onClick={() => setReplay((n) => n + 1)}
                        radius="xl"
                        size="compact-xs"
                        variant="subtle"
                    >
                        Play the entrance
                    </Button>
                )}
            </div>
        </div>
    );
};

// Edit your own profile (or, `helping`, an admin fixes a friend's). One column on phones with the preview
// on top; on wide screens the preview sits beside the form. Nothing is saved until Save (pictures apart,
// they save when picked); Undo puts everything back to how it was when the editor opened. Looks and the
// Game Style save in the same request (Hermes Music 3.18+; older ones get the looks one by one).
export const ProfileEditor = ({
    helping = false,
    onDone,
    profile,
}: {
    helping?: boolean;
    onDone: () => void;
    profile: SourProfile;
}) => {
    const url = useHermesUrl();
    const own = useSourStore((state) => state.me);
    const me: Me | null = helping && own ? { as: own.id, id: profile.id, key: own.key } : own;
    const myProfile = useMyProfile().data;
    const queryClient = useQueryClient();
    const lookList = useLooks().data;
    // your own profile comes with its private bits (pictures history, perks, what you have)
    const full: SourProfile = helping ? profile : { ...profile, ...(myProfile ?? {}) };
    const original = draftOf(profile);
    const [draft, setDraftState] = useState<Draft>(original);
    const [section, setSection] = useState<SectionId>('photo');
    const [busy, setBusy] = useState(false);
    const [folded, setFolded] = useState(false);
    const [whole, setWhole] = useState(false);

    const refresh = () => {
        queryClient.invalidateQueries({ queryKey: ['sour-profiles', url] });
        queryClient.invalidateQueries({ queryKey: [helping ? 'sour-help' : 'sour-me', url] });
    };
    const setDraft = (change: (d: Draft) => Draft) => setDraftState(change);
    const kit: EditorKit = {
        busy,
        draft,
        helping,
        looks: looksFor(lookList?.items ?? [], full),
        // a friend's looks need Hermes Music 3.18 (an older one only lets them change their own)
        looksOpen: !helping || !!full.looksFree,
        me,
        profile: full,
        refresh,
        setBusy,
        setC: (changes: Partial<ProfileCustom>) =>
            setDraftState((d) => ({ ...d, custom: { ...d.custom, ...changes } })),
        setDraft,
        setLook: (slot, id) => setDraftState((d) => ({ ...d, looks: { ...d.looks, [slot]: id } })),
    };
    const dirty = JSON.stringify(draft) !== JSON.stringify(original);
    const sections = SECTIONS.filter(
        (s) =>
            (s.id !== 'account' || !helping) &&
            (s.id !== 'extras' || (!helping && !!full.perks?.length)),
    );

    const save = async () => {
        if (!me) return;
        setBusy(true);
        try {
            const changed = LOOK_SLOTS.filter((slot) => draft.looks[slot] !== original.looks[slot]);
            const looks = Object.fromEntries(changed.map((slot) => [slot, draft.looks[slot]]));
            const free = !!full.looksFree;
            await sourApi.update(url, me, {
                away: draft.away,
                bio: draft.bio,
                color: draft.color,
                custom: draft.custom,
                name: draft.name,
                status: draft.status,
                ...(free && changed.length ? { looks } : {}),
                ...(free && draft.style !== original.style ? { style: draft.style } : {}),
            });
            // an older Hermes Music: the looks one by one, as its shop did
            if (!free && !helping) {
                for (const slot of changed) {
                    await shopPost(url, 'equip', {
                        item: draft.looks[slot],
                        key: me.key,
                        profile: me.id,
                        slot,
                    });
                }
            }
            if (!helping) useGroupPlayStore.getState().actions.setUserName(draft.name);
            toast.success({ message: helping ? `Saved ${draft.name}'s profile` : 'Profile saved' });
            refresh();
            onDone();
        } catch (error) {
            toast.error({ message: (error as Error).message });
        } finally {
            setBusy(false);
        }
    };

    const preview = withDraft(full, draft);
    const body = {
        about: <AboutSection kit={kit} />,
        account: <AccountSection kit={kit} onDone={onDone} />,
        avatar: <AvatarSection kit={kit} />,
        colours: <ColoursSection kit={kit} />,
        effects: <EffectsSection kit={kit} />,
        extras: <PerksSection kit={kit} />,
        music: <MusicSection kit={kit} />,
        name: <NameSection kit={kit} />,
        photo: <PhotoSection kit={kit} />,
        privacy: <PrivacySection kit={kit} />,
    }[section];

    return (
        <div className={styles.root}>
            <div className={styles.layout}>
                <aside className={styles.side}>
                    <div className={styles.sideHead}>
                        <span className={styles.sideTitle}>Preview</span>
                        <Button
                            onClick={() => setFolded((f) => !f)}
                            radius="xl"
                            size="compact-xs"
                            variant="subtle"
                        >
                            {folded ? 'Show' : 'Hide'}
                        </Button>
                    </div>
                    {!folded && (
                        <>
                            <PreviewCard profile={preview} />
                            <Button
                                onClick={() => setWhole((w) => !w)}
                                radius="xl"
                                size="compact-xs"
                                variant="subtle"
                                w="fit-content"
                            >
                                {whole ? 'Hide the whole profile' : 'See the whole profile'}
                            </Button>
                            {whole && (
                                <div className={styles.whole}>
                                    <ProfileView preview profile={preview} />
                                </div>
                            )}
                        </>
                    )}
                </aside>
                <div className={styles.main}>
                    {helping && (
                        <Text className={styles.notice} size="sm">
                            You&apos;re editing <b>{profile.name}</b>&apos;s profile for them.
                        </Text>
                    )}
                    <nav aria-label="Parts of your profile" className={styles.nav}>
                        {sections.map((s) => (
                            <button
                                aria-current={section === s.id ? 'page' : undefined}
                                className={clsx(styles.pill, section === s.id && styles.pillOn)}
                                key={s.id}
                                onClick={() => setSection(s.id)}
                                type="button"
                            >
                                <SailIcon icon={s.icon} pixel={s.pixel} size={16} />
                                {s.label}
                            </button>
                        ))}
                    </nav>
                    <section className={styles.body}>{body}</section>
                </div>
            </div>
            <div className={styles.bar}>
                <Button
                    disabled={!dirty || busy}
                    onClick={() => setDraftState(original)}
                    radius="xl"
                    variant="subtle"
                >
                    Undo changes
                </Button>
                <span className={styles.barNote}>{dirty ? 'Not saved yet' : ''}</span>
                <Button onClick={onDone} radius="xl" variant="default">
                    Cancel
                </Button>
                <Button disabled={busy || !me} onClick={save} radius="xl" variant="filled">
                    Save
                </Button>
            </div>
        </div>
    );
};
