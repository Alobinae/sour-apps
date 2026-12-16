import { closeAllModals } from '@mantine/modals';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import peopleStyles from '../components/people.module.css';
import styles from './edit-profile.module.css';

import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { bannerUrl, readPicture, sourApi } from '/@/renderer/features/sour/api/sour-api';
import { EmojiPicker, firstGrapheme } from '/@/renderer/features/sour/components/emoji-picker';
import { ProfileAvatar } from '/@/renderer/features/sour/components/profile-bits';
import {
    bannerClass,
    bannerStyle,
    ItemPreview,
    nameClass,
} from '/@/renderer/features/sour/components/shop-looks';
import { type EditorKit } from '/@/renderer/features/sour/edit-profile/editor-types';
import { Block, type Tile, Tiles } from '/@/renderer/features/sour/edit-profile/tiles';
import { fontChoices } from '/@/renderer/features/sour/fonts';
import {
    LOOK_SLOTS,
    type LookItem,
    type LookSlot,
    shopPost,
    UPDATE_HERMES,
    useStyleShop,
} from '/@/renderer/features/sour/shop/shop-api';
import { gameStyleOf, styleName } from '/@/renderer/features/sour/skins/game-styles/game-styles';
import { StyleSwatch } from '/@/renderer/features/sour/skins/game-styles/style-swatch';
import { toggleStage } from '/@/renderer/features/sour/stage/sour-stage';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import { AppRoute } from '/@/renderer/router/routes';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { ColorInput } from '/@/shared/components/color-input/color-input';
import { FileButton } from '/@/shared/components/file-button/file-button';
import { Group } from '/@/shared/components/group/group';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Switch } from '/@/shared/components/switch/switch';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

const SWATCHES = ['#60a5fa', '#a78bfa', '#22d3ee', '#4ade80', '#fb923c', '#fb7185', '#facc15'];
const NONE = 'none';
const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/gif';

const ofSlot = (kit: EditorKit, slot: LookSlot) => kit.looks.filter((i) => i.slot === slot);

// the person's own picture with a look on it, for decoration and frame tiles
const avatarWith = (
    kit: EditorKit,
    over: { decoration?: string; frame?: string; free?: string },
): Tile['preview'] => (
    <ProfileAvatar
        profile={{
            avatar: kit.profile.avatar,
            custom: over.free ? { frame: over.free } : {},
            decoration: over.decoration ?? null,
            id: kit.profile.id,
            looks: over.frame ? { frame: over.frame } : {},
            name: kit.draft.name || kit.profile.name,
        }}
        size={40}
    />
);

const lookTiles = (items: LookItem[], preview: (it: LookItem) => Tile['preview']): Tile[] =>
    items.map((it) => ({ id: it.id, label: it.name, preview: preview(it) }));

const noneTile = (label = 'None'): Tile => ({
    id: NONE,
    label,
    preview: <span className={styles.noneMark}>-</span>,
});

// pictures save as soon as they are picked (as before 0.17)
const usePictures = (kit: EditorKit) => {
    const url = useHermesUrl();
    const pick = (kind: 'avatar' | 'background' | 'banner', file: File | null) => {
        if (!file || !kit.me) return;
        const me = kit.me;
        kit.setBusy(true);
        readPicture(file, kind === 'avatar' ? 512 : 1800, kind === 'avatar' ? 3000000 : 6000000)
            .then((data) => sourApi.setImage(url, me, kind, data))
            .then(kit.refresh)
            .catch((error: Error) => toast.error({ message: error.message }))
            .finally(() => kit.setBusy(false));
    };
    const remove = (kind: 'avatar' | 'background' | 'banner') => {
        if (!kit.me) return;
        sourApi
            .setImage(url, kit.me, kind, null)
            .then(kit.refresh)
            .catch((error: Error) => toast.error({ message: error.message }));
    };
    const buttons = (kind: 'avatar' | 'background' | 'banner', label: string, has: boolean) => (
        <Group gap="xs">
            <FileButton accept={IMAGE_TYPES} onChange={(file) => pick(kind, file)}>
                {(props) => (
                    <Button {...props} disabled={kit.busy} radius="xl" size="xs" variant="default">
                        {has ? `Change ${label}` : `Add ${label}`}
                    </Button>
                )}
            </FileButton>
            {has && (
                <Button onClick={() => remove(kind)} radius="xl" size="xs" variant="subtle">
                    Remove
                </Button>
            )}
        </Group>
    );
    return { buttons };
};

// ---------- 1. Photo & banner ----------
export const PhotoSection = ({ kit }: { kit: EditorKit }) => {
    const url = useHermesUrl();
    const { buttons } = usePictures(kit);
    const [sticker, setSticker] = useState('');
    const { draft, profile, setC } = kit;
    const c = draft.custom;
    const picture = bannerUrl(url, profile);
    const pos = c.bannerPos || { x: 50, y: 50, zoom: 100 };
    const accent = c.theme?.accent || profile.color || '#60a5fa';
    const fade = `linear-gradient(135deg, ${(c.gradient?.length ? c.gradient : [accent, 'rgb(20 20 30)']).join(', ')})`;
    const own: Tile = picture
        ? {
              id: NONE,
              label: 'My picture',
              preview: (
                  <span
                      className={styles.bannerSwatch}
                      style={{ backgroundImage: `url("${picture}")` }}
                  />
              ),
          }
        : {
              id: NONE,
              label: 'Colour fade',
              preview: <span className={styles.bannerSwatch} style={{ backgroundImage: fade }} />,
          };
    const banner = draft.looks.banner;
    return (
        <>
            <Block
                note="GIFs work. Pictures save as soon as you pick them."
                title="Profile picture"
            >
                {buttons('avatar', 'picture', !!profile.avatar)}
                {!!profile.avatarHistory?.length && (
                    <Group gap="xs">
                        <Text isMuted size="xs">
                            Earlier pictures:
                        </Text>
                        {profile.avatarHistory.map((v) => (
                            <button
                                className={styles.historyPic}
                                key={v}
                                onClick={() =>
                                    kit.me &&
                                    sourApi
                                        .restoreAvatar(url, kit.me, v)
                                        .then(kit.refresh)
                                        .catch((error: Error) =>
                                            toast.error({ message: error.message }),
                                        )
                                }
                                title="Use this picture again"
                                type="button"
                            >
                                <img
                                    alt=""
                                    src={`${url}/api/profiles/${profile.id}/avatar?v=${v}`}
                                />
                            </button>
                        ))}
                    </Group>
                )}
            </Block>
            {kit.looksOpen && (
                <Tiles
                    label="Banner"
                    note="Your own picture, or a pattern"
                    onPick={(id) => kit.setLook('banner', id === NONE ? null : id)}
                    tiles={[
                        own,
                        ...lookTiles(ofSlot(kit, 'banner'), (it) => (
                            <span
                                className={`${styles.bannerSwatch} ${bannerClass(it.id) ?? ''}`}
                                style={bannerStyle(it.id)}
                            />
                        )),
                    ]}
                    value={banner || NONE}
                />
            )}
            <Block title={picture ? 'Banner picture' : 'Your own banner'}>
                {buttons('banner', 'banner picture', !!profile.banner)}
                {picture && !banner && (
                    <>
                        <Slider
                            label={(v) => `left/right ${v}%`}
                            onChange={(x) => setC({ bannerPos: { ...pos, x } })}
                            value={pos.x}
                        />
                        <Slider
                            label={(v) => `up/down ${v}%`}
                            onChange={(y) => setC({ bannerPos: { ...pos, y } })}
                            value={pos.y}
                        />
                        <Slider
                            label={(v) => `zoom ${v}%`}
                            max={300}
                            min={100}
                            onChange={(zoom) => setC({ bannerPos: { ...pos, zoom } })}
                            value={pos.zoom}
                        />
                    </>
                )}
                {!picture && !banner && (
                    <Group gap="xs">
                        {[0, 1, 2].map((i) => (
                            <ColorInput
                                key={i}
                                onChange={(v) => {
                                    const g = [...(c.gradient || [])];
                                    g[i] = v;
                                    setC({ gradient: g.filter(Boolean) });
                                }}
                                placeholder={`Colour ${i + 1}`}
                                swatches={SWATCHES}
                                value={c.gradient?.[i] || ''}
                                w={130}
                            />
                        ))}
                    </Group>
                )}
                <Switch
                    checked={!!c.bannerPan}
                    label="Slowly pan my banner"
                    onChange={(e) => setC({ bannerPan: e.currentTarget.checked })}
                />
            </Block>
            <Block title="Words and stickers on the banner">
                <TextInput
                    aria-label="Header"
                    onChange={(e) => setC({ header: e.currentTarget.value })}
                    placeholder="A header, like Zesty's corner"
                    value={c.header || ''}
                />
                <Group gap="xs">
                    <TextInput
                        aria-label="Sticker"
                        maxLength={4}
                        onChange={(e) => setSticker(e.currentTarget.value)}
                        placeholder="⭐"
                        value={sticker}
                        w={80}
                    />
                    <Button
                        disabled={!sticker.trim() || (c.stickers || []).length >= 8}
                        onClick={() => {
                            setC({
                                stickers: [
                                    ...(c.stickers || []),
                                    {
                                        emoji: sticker,
                                        x: 10 + Math.random() * 80,
                                        y: 15 + Math.random() * 60,
                                    },
                                ],
                            });
                            setSticker('');
                        }}
                        radius="xl"
                        size="xs"
                        variant="default"
                    >
                        Add sticker
                    </Button>
                </Group>
                {(c.stickers || []).map((s, i) => (
                    <Group gap="xs" key={`${s.emoji}-${i}`} wrap="nowrap">
                        <Text>{s.emoji}</Text>
                        <Slider
                            aria-label="Left or right"
                            flex={1}
                            onChange={(x) =>
                                setC({
                                    stickers: (c.stickers || []).map((t, j) =>
                                        j === i ? { ...t, x } : t,
                                    ),
                                })
                            }
                            value={s.x}
                        />
                        <Slider
                            aria-label="Up or down"
                            flex={1}
                            onChange={(y) =>
                                setC({
                                    stickers: (c.stickers || []).map((t, j) =>
                                        j === i ? { ...t, y } : t,
                                    ),
                                })
                            }
                            value={s.y}
                        />
                        <ActionIcon
                            icon="x"
                            onClick={() =>
                                setC({ stickers: (c.stickers || []).filter((_, j) => j !== i) })
                            }
                            size="xs"
                            tooltip={{ label: 'Remove sticker' }}
                            variant="subtle"
                        />
                    </Group>
                ))}
            </Block>
            <Block note="Behind your whole profile page" title="Background picture">
                {buttons('background', 'background', !!profile.background)}
            </Block>
        </>
    );
};

// ---------- 2. Name ----------
// the free name effects (custom.nameEffect) and the shop's name styles (looks.nameStyle) are one list
const FREE_NAME = [
    { className: peopleStyles.nameShimmer, effect: 'shimmer', label: 'Soft shimmer' },
    { className: peopleStyles.nameRainbow, effect: 'rainbow', label: 'Rainbow' },
    { className: peopleStyles.nameGlow, effect: 'glow', label: 'Soft glow' },
];

export const NameSection = ({ kit }: { kit: EditorKit }) => {
    const { draft, profile, setC, setDraft } = kit;
    const c = draft.custom;
    const shown = draft.name || profile.name;
    const value = draft.looks.nameStyle
        ? draft.looks.nameStyle
        : c.nameEffect && c.nameEffect !== 'none'
          ? `free:${c.nameEffect}`
          : NONE;
    const pick = (id: string) => {
        if (id.startsWith('free:')) {
            setC({ nameEffect: id.slice(5) });
            kit.setLook('nameStyle', null);
        } else {
            setC({ nameEffect: 'none' });
            kit.setLook('nameStyle', id === NONE ? null : id);
        }
    };
    const tiles: Tile[] = [
        noneTile('Plain'),
        ...FREE_NAME.map((f) => ({
            id: `free:${f.effect}`,
            label: f.label,
            // (0.17.3) sour-deco: the moving name effects hold still while the app is behind other windows
            preview: (
                <span className={`${styles.nameSample} ${f.className} sour-deco`}>{shown}</span>
            ),
        })),
        ...(kit.looksOpen
            ? lookTiles(ofSlot(kit, 'nameStyle'), (it) => (
                  <span className={`${styles.nameSample} ${nameClass(it.id) ?? ''} sour-deco`}>
                      {shown}
                  </span>
              ))
            : []),
    ];
    return (
        <>
            <Block title="Your name">
                <TextInput
                    aria-label="Name"
                    onChange={(e) => {
                        const name = e.currentTarget.value;
                        setDraft((d) => ({ ...d, name }));
                    }}
                    value={draft.name}
                />
            </Block>
            <Tiles label="Name style" onPick={pick} tiles={tiles} value={value} />
            <Block title="Font">
                <Select
                    aria-label="Name font"
                    data={fontChoices(profile.perks)}
                    onChange={(v) => setC({ nameFont: v || 'default' })}
                    searchable
                    value={c.nameFont || 'default'}
                />
            </Block>
            <Block title="Mood emoji and nickname">
                <TextInput
                    aria-label="Mood emoji"
                    onChange={(e) => setC({ emoji: firstGrapheme(e.currentTarget.value.trim()) })}
                    placeholder="🎧"
                    rightSection={<EmojiPicker onPick={(e) => setC({ emoji: e })} />}
                    value={c.emoji || ''}
                />
                <Select
                    aria-label="Nickname"
                    data={[
                        { label: 'No nickname', value: '' },
                        ...(profile.nicknames || []).map((n) => ({
                            label: `${n.nick} (from ${n.fromName})`,
                            value: n.nick,
                        })),
                    ]}
                    description="Friends suggest nicknames from your profile; pick the one to show."
                    onChange={(v) => setC({ nickname: v || '' })}
                    value={c.nickname || ''}
                />
            </Block>
        </>
    );
};

// ---------- 3. Avatar extras ----------
const FREE_FRAMES = [
    { label: 'Rainbow', value: 'rainbow' },
    { label: 'Gold', value: '#facc15' },
    { label: 'Silver', value: '#cbd5e1' },
];

export const AvatarSection = ({ kit }: { kit: EditorKit }) => {
    const { draft, setC } = kit;
    const c = draft.custom;
    const accent = c.theme?.accent || '#60a5fa';
    // the free frames (custom.frame) and the shop's frames (looks.frame) are one list
    const freeFrame = c.frame
        ? FREE_FRAMES.some((f) => f.value === c.frame)
            ? `free:${c.frame}`
            : 'free:accent'
        : null;
    const frameValue = draft.looks.frame || freeFrame || NONE;
    const pickFrame = (id: string) => {
        if (id.startsWith('free:')) {
            const v = id.slice(5);
            setC({ frame: v === 'accent' ? accent : v });
            kit.setLook('frame', null);
        } else {
            setC({ frame: '' });
            kit.setLook('frame', id === NONE ? null : id);
        }
    };
    return (
        <>
            {!kit.looksOpen && (
                <Text className={styles.notice} size="sm">
                    Looks for a friend can be changed here once Hermes Music is updated.{' '}
                    {UPDATE_HERMES}
                </Text>
            )}
            {kit.looksOpen && !kit.profile.looksFree && (
                <Text className={styles.notice} size="sm">
                    This Hermes Music still sells looks, so only the ones you bought are here. Newer
                    ones make every look free. {UPDATE_HERMES}
                </Text>
            )}
            {kit.looksOpen && (
                <Tiles
                    label="Decoration"
                    note="Sits on your picture"
                    onPick={(id) => kit.setLook('decoration', id === NONE ? null : id)}
                    tiles={[
                        noneTile(),
                        ...lookTiles(ofSlot(kit, 'decoration'), (it) =>
                            avatarWith(kit, { decoration: it.id }),
                        ),
                    ]}
                    value={draft.looks.decoration || NONE}
                />
            )}
            <Tiles
                label="Frame"
                note="A ring around your picture"
                onPick={pickFrame}
                tiles={[
                    noneTile(),
                    ...FREE_FRAMES.map((f) => ({
                        id: `free:${f.value}`,
                        label: f.label,
                        preview: avatarWith(kit, { free: f.value }),
                    })),
                    {
                        id: 'free:accent',
                        label: 'My accent colour',
                        preview: avatarWith(kit, { free: accent }),
                    },
                    ...(kit.looksOpen
                        ? lookTiles(ofSlot(kit, 'frame'), (it) => avatarWith(kit, { frame: it.id }))
                        : []),
                ]}
                value={frameValue}
            />
            {kit.looksOpen && <SavedLooks kit={kit} />}
            {kit.profile.admin && !kit.helping && kit.profile.looksFree && <AddLook kit={kit} />}
        </>
    );
};

// "Saved looks": everything you wear at once (decoration, frame, name style, banner, entrance, chat
// bubble, sidebar), kept on this device (they replace the shop's outfits and use the same list)
const SavedLooks = ({ kit }: { kit: EditorKit }) => {
    const saved = useSourStore((s) => s.outfits ?? []);
    const set = useSourStore((s) => s.set);
    const [name, setName] = useState('');
    const allowed = new Set(kit.looks.map((i) => i.id));
    const wear = (looks: Record<string, string | undefined>) => {
        for (const slot of LOOK_SLOTS) {
            const id = looks[slot] || null;
            if (!id || allowed.has(id)) kit.setLook(slot, id);
        }
        toast.info({ message: 'Put on. Press Save to keep it.' });
    };
    const current = Object.fromEntries(
        LOOK_SLOTS.map((slot) => [slot, kit.draft.looks[slot] ?? undefined]),
    );
    return (
        <Block note="Everything you wear at once, kept on this device" title="Saved looks">
            {!!saved.length && (
                <Group gap={6}>
                    {saved.map((o) => (
                        <Group gap={0} key={o.name} wrap="nowrap">
                            <Button
                                onClick={() => wear(o.looks)}
                                radius="xl"
                                size="xs"
                                variant="light"
                            >
                                {o.name}
                            </Button>
                            <ActionIcon
                                icon="x"
                                onClick={() =>
                                    set({ outfits: saved.filter((x) => x.name !== o.name) })
                                }
                                size="xs"
                                tooltip={{ label: `Forget ${o.name}` }}
                                variant="subtle"
                            />
                        </Group>
                    ))}
                </Group>
            )}
            <Group gap="xs">
                <TextInput
                    aria-label="Name for this look"
                    onChange={(e) => setName(e.currentTarget.value)}
                    placeholder="Name this look"
                    value={name}
                    w={180}
                />
                <Button
                    disabled={!name.trim()}
                    onClick={() => {
                        set({
                            outfits: [
                                ...saved.filter((o) => o.name !== name.trim()),
                                { looks: current, name: name.trim() },
                            ].slice(-8),
                        });
                        setName('');
                    }}
                    radius="xl"
                    size="xs"
                    variant="default"
                >
                    Save what I&apos;m wearing
                </Button>
            </Group>
        </Block>
    );
};

// admins: a decoration from their own picture, free for everyone
const AddLook = ({ kit }: { kit: EditorKit }) => {
    const url = useHermesUrl();
    const qc = useQueryClient();
    const [name, setName] = useState('');
    const [image, setImage] = useState<null | string>(null);
    const file = useRef<HTMLInputElement>(null);
    return (
        <Block
            note="A PNG with a see-through background works best"
            title="Add a decoration for everyone (admins)"
        >
            <Group gap="xs">
                <TextInput
                    aria-label="Decoration name"
                    onChange={(e) => setName(e.currentTarget.value)}
                    placeholder="Name"
                    value={name}
                    w={180}
                />
                <Button
                    onClick={() => file.current?.click()}
                    radius="xl"
                    size="xs"
                    variant="default"
                >
                    {image ? 'Picture picked' : 'Pick a picture'}
                </Button>
                <Button
                    disabled={!name.trim() || !image || !kit.me}
                    onClick={() =>
                        kit.me &&
                        shopPost(url, 'items', {
                            image,
                            key: kit.me.key,
                            name,
                            profile: kit.me.id,
                            slot: 'decoration',
                        })
                            .then(() => {
                                toast.success({ message: `${name} is a decoration for everyone` });
                                setName('');
                                setImage(null);
                                qc.invalidateQueries({ queryKey: ['sour-looks', url] });
                            })
                            .catch((e: Error) => toast.error({ message: e.message }))
                    }
                    radius="xl"
                    size="xs"
                    variant="filled"
                >
                    Add
                </Button>
            </Group>
            <input
                accept={IMAGE_TYPES}
                hidden
                onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    if (!f) return;
                    const fr = new FileReader();
                    fr.onload = () => setImage(String(fr.result));
                    fr.readAsDataURL(f);
                }}
                ref={file}
                type="file"
            />
        </Block>
    );
};

// ---------- 4. Effects ----------
export const EffectsSection = ({ kit }: { kit: EditorKit }) => {
    const phone = useIsMobile();
    if (!kit.looksOpen) {
        return (
            <Text className={styles.notice} size="sm">
                Looks for a friend can be changed here once Hermes Music is updated. {UPDATE_HERMES}
            </Text>
        );
    }
    const pick = (slot: LookSlot) => (id: string) => kit.setLook(slot, id === NONE ? null : id);
    const tiles = (slot: LookSlot) => [
        noneTile(),
        ...lookTiles(ofSlot(kit, slot), (it) => (
            <ItemPreview id={it.id} name={it.name} slot={it.slot} />
        )),
    ];
    return (
        <>
            <Tiles
                label="Entrance"
                note="Plays when someone opens your profile"
                onPick={pick('effect')}
                tiles={tiles('effect')}
                value={kit.draft.looks.effect || NONE}
            />
            <Tiles
                label="Chat bubble"
                note="Your messages in Group Play and Listen Along"
                onPick={pick('bubble')}
                tiles={tiles('bubble')}
                value={kit.draft.looks.bubble || NONE}
            />
            {!phone && (
                <Tiles
                    label="Sidebar"
                    note="Your own sidebar, in the looks that have one (Sour Studio > Layout)"
                    onPick={pick('sidebar')}
                    tiles={tiles('sidebar')}
                    value={kit.draft.looks.sidebar || NONE}
                />
            )}
        </>
    );
};

// ---------- 5. Colours & layout ----------
export const ColoursSection = ({ kit }: { kit: EditorKit }) => {
    const { draft, setC } = kit;
    const c = draft.custom;
    return (
        <>
            <Block title="Colours">
                <div className={styles.colours}>
                    <ColorInput
                        label="Accent"
                        onChange={(accent) => setC({ theme: { ...c.theme, accent } })}
                        swatches={SWATCHES}
                        value={c.theme?.accent || ''}
                    />
                    <ColorInput
                        label="Card"
                        onChange={(card) => setC({ theme: { ...c.theme, card } })}
                        value={c.theme?.card || ''}
                    />
                    <ColorInput
                        label="Page"
                        onChange={(background) => setC({ theme: { ...c.theme, background } })}
                        value={c.theme?.background || ''}
                    />
                </div>
            </Block>
            <Block title="How your profile page is laid out">
                <SegmentedControl
                    data={[
                        { label: 'Classic', value: 'classic' },
                        { label: 'Centered', value: 'centered' },
                        { label: 'Compact', value: 'compact' },
                    ]}
                    onChange={(v) => setC({ layout: (v || 'classic') as 'classic' })}
                    value={c.layout || 'classic'}
                />
                <Switch
                    checked={c.moodRing !== false}
                    description="A coloured ring from what you've been playing"
                    label="Mood ring"
                    onChange={(e) => setC({ moodRing: e.currentTarget.checked })}
                />
            </Block>
            <GameStylePicker kit={kit} />
        </>
    );
};

// the Game Style you use (the ones you have; they're bought in the Shop)
const GameStylePicker = ({ kit }: { kit: EditorKit }) => {
    const navigate = useNavigate();
    const shop = useStyleShop().data;
    const owned = kit.profile.ownedStyles ?? [];
    if (!kit.profile.shopVersion) return null;
    if (!owned.length) {
        if (kit.helping) return null;
        return (
            <Block title="Game Style">
                <Text isMuted size="sm">
                    Game Styles change how all of Sour Player looks. They&apos;re in the Shop.
                </Text>
                <Button
                    onClick={() => {
                        closeAllModals();
                        navigate(AppRoute.SOUR_SHOP);
                    }}
                    radius="xl"
                    size="xs"
                    variant="default"
                    w="fit-content"
                >
                    Open the Shop
                </Button>
            </Block>
        );
    }
    return (
        <Tiles
            label="Game Style"
            note="Changes how all of Sour Player looks, on every device"
            onPick={(id) => kit.setDraft((d) => ({ ...d, style: id === NONE ? null : id }))}
            tiles={[
                noneTile(),
                ...owned.map((id) => {
                    const known = gameStyleOf(id);
                    return {
                        id,
                        label:
                            shop?.items.find((i) => i.id === id)?.name ??
                            known?.name ??
                            styleName(id),
                        preview: <StyleSwatch id={id} />,
                    };
                }),
            ]}
            value={kit.draft.style || NONE}
        />
    );
};

// ---------- extras only some people have ----------
export const PerksSection = ({ kit }: { kit: EditorKit }) => {
    const perks = kit.profile.perks ?? [];
    const openStage = () => {
        closeAllModals();
        toggleStage(true);
    };
    const pickFont = (font: string) => kit.setC({ nameFont: font });
    return (
        <>
            <Text isMuted size="sm">
                Only you have these.
            </Text>
            {perks.includes('determination') && (
                <Block title="Determination font">
                    <Text size="sm">For your name, your playlists and the whole app.</Text>
                    <Button
                        onClick={() => pickFont('determination')}
                        radius="xl"
                        size="xs"
                        variant="default"
                        w="fit-content"
                    >
                        Use it for my name
                    </Button>
                </Block>
            )}
            {perks.includes('determination') && (
                <Block title="Soul visualizer">
                    <Text size="sm">Pick it in Sour Stage &gt; Visualizer.</Text>
                    <Button
                        onClick={openStage}
                        radius="xl"
                        size="xs"
                        variant="default"
                        w="fit-content"
                    >
                        Open Sour Stage
                    </Button>
                </Block>
            )}
            {kit.profile.admin && (
                <Block title="Royal blue name">
                    <Text size="sm">
                        Navidrome admins have a royal blue name everywhere. A name style that paints
                        the letters shows instead of it.
                    </Text>
                </Block>
            )}
            {perks.includes('skyrim') && (
                <Block title="Skyrim font">
                    <Button
                        onClick={() => pickFont('skyrim')}
                        radius="xl"
                        size="xs"
                        variant="default"
                        w="fit-content"
                    >
                        Use it for my name
                    </Button>
                </Block>
            )}
            {perks.includes('gavin') && (
                <Block title="Lightning visualizer and an orange name">
                    <Text size="sm">
                        The lightning visualizer is in Sour Stage &gt; Visualizer; your name is
                        orange everywhere.
                    </Text>
                    <Button
                        onClick={openStage}
                        radius="xl"
                        size="xs"
                        variant="default"
                        w="fit-content"
                    >
                        Open Sour Stage
                    </Button>
                </Block>
            )}
        </>
    );
};
