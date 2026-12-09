import { useState } from 'react';

import styles from './edit-profile.module.css';

import { toGroupSong } from '/@/renderer/features/group-play/api/group-play-api';
import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { type ProfileCustom, sourApi, timeAgo } from '/@/renderer/features/sour/api/sour-api';
import { AlbumOfWeekPicker } from '/@/renderer/features/sour/components/album-picker';
import { SongCover } from '/@/renderer/features/sour/components/profile-bits';
import { SECTIONS } from '/@/renderer/features/sour/components/profile-view';
import { ProfileEditor10 } from '/@/renderer/features/sour/components/social10';
import { type EditorKit } from '/@/renderer/features/sour/edit-profile/editor-types';
import { Block } from '/@/renderer/features/sour/edit-profile/tiles';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { playSound, SOUNDS } from '/@/renderer/features/sour/utils/sounds';
import { usePlayerSong } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { Textarea } from '/@/shared/components/textarea/textarea';
import { toast } from '/@/shared/components/toast/toast';

const weekNow = () => {
    const d = new Date();
    const start = new Date(d.getFullYear(), 0, 1);
    const week = Math.ceil(((+d - +start) / 86400000 + start.getDay() + 1) / 7);
    return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
};

// ---------- 6. About me ----------
export const AboutSection = ({ kit }: { kit: EditorKit }) => {
    const { draft, setC, setDraft } = kit;
    const c = draft.custom;
    return (
        <>
            <Block title="Status and away message">
                <TextInput
                    label="Status for today"
                    onChange={(e) => {
                        const status = e.currentTarget.value;
                        setDraft((d) => ({ ...d, status }));
                    }}
                    placeholder="studying, send lo-fi"
                    value={draft.status}
                />
                <TextInput
                    label="Away message (shown while you're offline)"
                    onChange={(e) => {
                        const away = e.currentTarget.value;
                        setDraft((d) => ({ ...d, away }));
                    }}
                    placeholder="brb, at work"
                    value={draft.away}
                />
            </Block>
            <Block title="About you">
                <Textarea
                    autosize
                    label="Bio"
                    maxRows={6}
                    minRows={2}
                    onChange={(e) => {
                        const bio = e.currentTarget.value;
                        setDraft((d) => ({ ...d, bio }));
                    }}
                    value={draft.bio}
                />
                <Textarea
                    autosize
                    label="Inside jokes"
                    maxRows={6}
                    minRows={2}
                    onChange={(e) => setC({ jokes: e.currentTarget.value })}
                    placeholder="Group lore, quotes, nicknames..."
                    value={c.jokes || ''}
                />
                <TextInput
                    label="Birthday (friends see a cake, and Sour Radio celebrates)"
                    onChange={(e) => setC({ birthday: e.currentTarget.value })}
                    type="date"
                    value={c.birthday || ''}
                />
            </Block>
            <Block note="Everyone hears it when you join a group" title="Join sound">
                <Group align="flex-end" gap="xs" wrap="nowrap">
                    <Select
                        aria-label="Join sound"
                        data={SOUNDS.map((s) => ({
                            label: s === 'none' ? 'No sound' : s,
                            value: s,
                        }))}
                        flex={1}
                        onChange={(v) => setC({ joinSound: v || 'none' })}
                        value={c.joinSound || 'none'}
                    />
                    <Button onClick={() => playSound(c.joinSound)} radius="xl" variant="default">
                        Play
                    </Button>
                </Group>
            </Block>
        </>
    );
};

// ---------- 7. Music ----------
export const MusicSection = ({ kit }: { kit: EditorKit }) => {
    const { draft, setC } = kit;
    const c = draft.custom;
    const current = usePlayerSong();
    const order = c.sections?.order?.length ? c.sections.order : SECTIONS.map(([id]) => id);
    const fullOrder = [...order, ...SECTIONS.map(([id]) => id).filter((id) => !order.includes(id))];
    const hidden = c.sections?.hidden || [];
    const moveSection = (id: string, by: number) => {
        const list = [...fullOrder];
        const at = list.indexOf(id);
        const to = Math.max(0, Math.min(list.length - 1, at + by));
        list.splice(at, 1);
        list.splice(to, 0, id);
        setC({ sections: { hidden, order: list } });
    };
    const songPicker = (
        label: string,
        song: null | undefined | { title: string },
        onSet: () => void,
        onClear: () => void,
    ) => (
        <Group gap="xs" justify="space-between">
            <Text size="sm">
                {label}: <b>{song ? song.title : 'none'}</b>
            </Text>
            <Group gap={4}>
                <Button
                    disabled={!current}
                    onClick={onSet}
                    radius="xl"
                    size="compact-xs"
                    variant="default"
                >
                    Use the song playing
                </Button>
                {song && (
                    <Button onClick={onClear} radius="xl" size="compact-xs" variant="subtle">
                        Clear
                    </Button>
                )}
            </Group>
        </Group>
    );
    return (
        <>
            <Block title="Album of the week">
                <AlbumOfWeekPicker
                    onChange={(albumOfWeek) => setC({ albumOfWeek: albumOfWeek ?? undefined })}
                    value={c.albumOfWeek ?? null}
                />
            </Block>
            <Block title="Songs">
                {songPicker(
                    'Signature song',
                    c.signatureSong,
                    () => current && setC({ signatureSong: toGroupSong(current) }),
                    () => setC({ signatureSong: null }),
                )}
                {songPicker(
                    'Song of the week',
                    c.spotlight?.song,
                    () => {
                        if (!current) return;
                        const week = weekNow();
                        const history =
                            c.spotlight && c.spotlight.week !== week
                                ? [c.spotlight, ...(c.spotlightHistory || [])]
                                : c.spotlightHistory || [];
                        setC({
                            spotlight: { song: toGroupSong(current), week },
                            spotlightHistory: history.slice(0, 12),
                        });
                    },
                    () => setC({ spotlight: null }),
                )}
            </Block>
            <Block title="Top 5">
                {(c.top5 || []).map((song, i) => (
                    <Group gap="xs" key={song.id} wrap="nowrap">
                        <Text w={16}>{i + 1}</Text>
                        <SongCover size={32} song={song} />
                        <Text flex={1} size="sm" truncate>
                            {song.title} - {song.artist}
                        </Text>
                        <ActionIcon
                            icon="arrowUp"
                            onClick={() => {
                                const list = [...(c.top5 || [])];
                                if (i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
                                setC({ top5: list });
                            }}
                            size="xs"
                            tooltip={{ label: 'Move up' }}
                            variant="subtle"
                        />
                        <ActionIcon
                            icon="x"
                            onClick={() =>
                                setC({ top5: (c.top5 || []).filter((s) => s.id !== song.id) })
                            }
                            size="xs"
                            tooltip={{ label: 'Remove' }}
                            variant="subtle"
                        />
                    </Group>
                ))}
                <Button
                    disabled={!current || (c.top5 || []).length >= 5}
                    onClick={() =>
                        current &&
                        setC({
                            top5: [
                                ...(c.top5 || []).filter((s) => s.id !== current.id),
                                toGroupSong(current),
                            ],
                        })
                    }
                    radius="xl"
                    size="xs"
                    variant="default"
                    w="fit-content"
                >
                    Add the song playing
                </Button>
            </Block>
            <div className={styles.block}>
                <ProfileEditor10
                    custom={c as never}
                    setC={(x) => setC(x as Partial<ProfileCustom>)}
                />
            </div>
            <Block note="Right-click a playlist > Pin to my profile" title="Pinned playlist">
                <Group gap="xs">
                    <Text size="sm">
                        <b>{c.pinnedPlaylist?.name || 'None'}</b>
                    </Text>
                    {c.pinnedPlaylist && (
                        <Button
                            onClick={() => setC({ pinnedPlaylist: undefined })}
                            radius="xl"
                            size="compact-xs"
                            variant="subtle"
                        >
                            Remove
                        </Button>
                    )}
                </Group>
            </Block>
            <Block note="Turn them off or move them" title="Parts of your profile">
                {fullOrder.map((id) => (
                    <Group gap="xs" key={id} wrap="nowrap">
                        <Switch
                            aria-label={SECTIONS.find(([key]) => key === id)?.[1] ?? id}
                            checked={!hidden.includes(id)}
                            onChange={(e) =>
                                setC({
                                    sections: {
                                        hidden: e.currentTarget.checked
                                            ? hidden.filter((h) => h !== id)
                                            : [...hidden, id],
                                        order: fullOrder,
                                    },
                                })
                            }
                        />
                        <Text flex={1} size="sm">
                            {SECTIONS.find(([key]) => key === id)?.[1] ?? id}
                        </Text>
                        <ActionIcon
                            icon="arrowUp"
                            onClick={() => moveSection(id, -1)}
                            size="xs"
                            tooltip={{ label: 'Move up' }}
                            variant="subtle"
                        />
                        <ActionIcon
                            icon="arrowDownS"
                            onClick={() => moveSection(id, 1)}
                            size="xs"
                            tooltip={{ label: 'Move down' }}
                            variant="subtle"
                        />
                    </Group>
                ))}
            </Block>
        </>
    );
};

// ---------- 8. Privacy ----------
export const PrivacySection = ({ kit }: { kit: EditorKit }) => {
    const { draft, helping, profile, setC } = kit;
    const c = draft.custom;
    const p = c.privacy || {};
    const setPrivacy = (changes: Partial<NonNullable<ProfileCustom['privacy']>>) =>
        setC({ privacy: { ...p, ...changes } });
    return (
        <>
            <Block title="Who sees what">
                <Switch
                    checked={!!p.private}
                    description="Others only see your name and picture."
                    label="Private profile"
                    onChange={(e) => setPrivacy({ private: e.currentTarget.checked })}
                />
                <Switch
                    checked={!!p.hideListening}
                    label="Hide what I'm listening to"
                    onChange={(e) => setPrivacy({ hideListening: e.currentTarget.checked })}
                />
                <Switch
                    checked={!!p.hideLastOnline}
                    label="Hide when I was last online"
                    onChange={(e) => setPrivacy({ hideLastOnline: e.currentTarget.checked })}
                />
                <Switch
                    checked={!!p.hideFavorites}
                    label="Hide my favourites"
                    onChange={(e) => setPrivacy({ hideFavorites: e.currentTarget.checked })}
                />
                <Switch
                    checked={!!p.hideStats}
                    description="Also keeps you off the weekly leaderboard."
                    label="Hide my stats"
                    onChange={(e) => setPrivacy({ hideStats: e.currentTarget.checked })}
                />
            </Block>
            <Block title="Being online">
                <Switch
                    checked={!!c.invisible}
                    description="You appear offline to everyone."
                    label="Invisible"
                    onChange={(e) => setC({ invisible: e.currentTarget.checked })}
                />
                <Switch
                    checked={!!c.dnd}
                    description="No popups for pings, wall notes or Sour Radio songs."
                    label="Do not disturb"
                    onChange={(e) => setC({ dnd: e.currentTarget.checked })}
                />
                <Switch
                    checked={!!c.visits}
                    description="Only you see the list. Turn it off and it stops recording."
                    label="Show me who looks at my profile"
                    onChange={(e) => setC({ visits: e.currentTarget.checked })}
                />
                {!!c.visits && !helping && (
                    <div className={styles.visits}>
                        {(profile.visits ?? []).slice(0, 10).map((v) => (
                            <Text key={`${v.from}-${v.at}`} size="xs">
                                {v.fromName} - {timeAgo(v.at)}
                            </Text>
                        ))}
                        {!profile.visits?.length && (
                            <Text isMuted size="xs">
                                Nobody yet.
                            </Text>
                        )}
                    </div>
                )}
            </Block>
            <Block
                note="Right-click a song > Hide from my activity"
                title="Songs hidden from your activity"
            >
                <Group gap={6}>
                    {(c.hiddenSongs || []).map((id) => (
                        <Button
                            key={id}
                            onClick={() =>
                                setC({ hiddenSongs: (c.hiddenSongs || []).filter((x) => x !== id) })
                            }
                            radius="xl"
                            rightSection={<span>&times;</span>}
                            size="compact-xs"
                            variant="default"
                        >
                            {id.slice(0, 8)}
                        </Button>
                    ))}
                    {!c.hiddenSongs?.length && (
                        <Text isMuted size="xs">
                            None.
                        </Text>
                    )}
                </Group>
            </Block>
        </>
    );
};

// ---------- 9. Account ----------
export const AccountSection = ({ kit, onDone }: { kit: EditorKit; onDone: () => void }) => {
    const url = useHermesUrl();
    const setStore = useSourStore((state) => state.set);
    const blocked = useSourStore((state) => state.blocked);
    const unblock = useSourStore((state) => state.unblock);
    const [linkCode, setLinkCode] = useState('');
    const [claimCode, setClaimCode] = useState('');
    const me = kit.me;
    return (
        <>
            {me?.account || kit.profile.account ? (
                <Block title="Your account">
                    <Text size="sm">
                        Signed in with your Navidrome account{' '}
                        <b>{me?.account || kit.profile.account}</b>. Log into the same account in
                        Sour Player on any device and your profile comes with it - no codes needed.
                    </Text>
                </Block>
            ) : (
                <Block title="Use your profile on another computer">
                    <Group gap="xs">
                        <Button
                            onClick={() =>
                                me &&
                                sourApi
                                    .link(url, me)
                                    .then((r) => setLinkCode(r.code))
                                    .catch((error: Error) =>
                                        toast.error({ message: error.message }),
                                    )
                            }
                            radius="xl"
                            size="xs"
                            variant="default"
                        >
                            Get a code
                        </Button>
                        {linkCode && (
                            <Text className={styles.linkCode}>
                                {linkCode}{' '}
                                <span className={styles.muted}>
                                    (type it on the other computer, works for 10 min)
                                </span>
                            </Text>
                        )}
                    </Group>
                    <Group gap="xs">
                        <TextInput
                            aria-label="Code from your other computer"
                            onChange={(e) => setClaimCode(e.currentTarget.value.toUpperCase())}
                            placeholder="Code from your other computer"
                            value={claimCode}
                        />
                        <Button
                            disabled={claimCode.length < 6}
                            onClick={() =>
                                sourApi
                                    .claim(url, claimCode)
                                    .then((r) => {
                                        setStore({ me: { id: r.id, key: r.key } });
                                        useGroupPlayStore
                                            .getState()
                                            .actions.setUserName(r.profile.name);
                                        toast.success({
                                            message: `This computer now uses ${r.profile.name}'s profile`,
                                        });
                                        kit.refresh();
                                        onDone();
                                    })
                                    .catch((error: Error) =>
                                        toast.error({ message: error.message }),
                                    )
                            }
                            radius="xl"
                            size="xs"
                            variant="default"
                        >
                            Use this code
                        </Button>
                    </Group>
                </Block>
            )}
            <Block
                note="Right-click a song > Block artist from Auto DJ"
                title="Blocked from Auto DJ"
            >
                <Group gap="xs">
                    {blocked.map((artist) => (
                        <Button
                            key={artist.name}
                            onClick={() => unblock(artist.name)}
                            radius="xl"
                            rightSection={<span>&times;</span>}
                            size="compact-xs"
                            variant="default"
                        >
                            {artist.name}
                        </Button>
                    ))}
                    {!blocked.length && (
                        <Text isMuted size="sm">
                            Nobody blocked.
                        </Text>
                    )}
                </Group>
            </Block>
        </>
    );
};
