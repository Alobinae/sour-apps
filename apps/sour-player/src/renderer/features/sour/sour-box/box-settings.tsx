import clsx from 'clsx';
import { type ReactNode, useMemo, useState } from 'react';

import styles from './box.module.css';

import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import {
    type BotItem,
    type BotKind,
    type BotMember,
    type BotState,
    type SourBox,
} from '/@/renderer/features/sour/sour-box/box-api';
import {
    ItemMenu,
    openAddSounds,
    openNamePlaylist,
    short,
} from '/@/renderer/features/sour/sour-box/box-library';
import { Button } from '/@/shared/components/button/button';
import { Drawer } from '/@/shared/components/drawer/drawer';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Slider } from '/@/shared/components/slider/slider';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

// Sour Box's settings, in a drawer: the voice channel, the volumes, "Hey Sour Box", the music video links,
// the watch page, and looking after the D&D library (rename, move, delete, playlists).

interface Props {
    box: SourBox;
    s: BotState;
}

export const Avatar = ({ m }: { m: BotMember }) =>
    m.avatar ? (
        <img alt={m.name} className={styles.avatar} src={m.avatar} title={m.name} />
    ) : (
        <span className={styles.avatar} title={m.name}>
            {m.name.slice(0, 1).toUpperCase()}
        </span>
    );

export const VolumeRow = ({
    box,
    label,
    layer,
    value,
}: {
    box: SourBox;
    label: string;
    layer: 'ambience' | 'master' | 'music' | 'sfx';
    value: number;
}) => (
    <div className={styles.vol}>
        <span>{label}</span>
        <Slider
            defaultValue={value}
            key={value}
            label={(v) => `${Math.round(v * 100)}%`}
            max={1.5}
            min={0}
            onChangeEnd={(v) => box.act('volume', { args: { layer, value: v } })}
            size="xs"
            step={0.05}
        />
    </div>
);

// the voice channels Sour Box can join, server by server
export const ChannelPicker = ({ box, s }: Props) => {
    const [busy, setBusy] = useState('');
    const v = s.voice;
    const join = async (guildId: string, channelId: string) => {
        setBusy(channelId);
        try {
            await box.act('join', { channelId, guildId });
        } catch {
            // the error is shown
        } finally {
            setBusy('');
        }
    };
    if (!s.online) {
        return (
            <Text isMuted size="sm">
                Sour Box is offline{s.error ? `: ${s.error}` : ''}.
            </Text>
        );
    }
    if (!s.guilds.length) {
        return (
            <Text size="sm">
                Sour Box isn&apos;t in a Discord server yet.{' '}
                {s.invite ? (
                    <a href={s.invite} rel="noreferrer" target="_blank">
                        Invite it to yours
                    </a>
                ) : (
                    'An admin can invite it from Hermes Music > Config.'
                )}
            </Text>
        );
    }
    return (
        <div className={styles.guilds}>
            {s.guilds.map((g) => (
                <div className={styles.guild} key={g.id}>
                    <span className={styles.guildName}>{g.name}</span>
                    {g.channels.length ? (
                        g.channels.map((c) => {
                            const here = v?.channelId === c.id;
                            const ppl = c.members.filter((m) => !m.bot);
                            return (
                                <div
                                    className={clsx(styles.channel, here && styles.channelHere)}
                                    key={c.id}
                                >
                                    <Icon icon="volumeNormal" />
                                    <span className={styles.channelName}>{c.name}</span>
                                    <span className={styles.avatars}>
                                        {ppl.slice(0, 5).map((m) => (
                                            <Avatar key={m.id} m={m} />
                                        ))}
                                    </span>
                                    {here ? (
                                        <span className={styles.here}>here</span>
                                    ) : (
                                        <Button
                                            disabled={!c.canJoin || !!busy}
                                            loading={busy === c.id}
                                            onClick={() => join(g.id, c.id)}
                                            radius="xl"
                                            size="compact-sm"
                                            variant={ppl.length ? 'filled' : 'default'}
                                        >
                                            {c.canJoin ? 'Join' : 'No access'}
                                        </Button>
                                    )}
                                </div>
                            );
                        })
                    ) : (
                        <Text isMuted size="sm">
                            No voice channels Sour Box can see here.
                        </Text>
                    )}
                </div>
            ))}
        </div>
    );
};

const Section = ({
    children,
    title,
    trailing,
}: {
    children?: ReactNode;
    title: string;
    trailing?: ReactNode;
}) => (
    <section className={styles.group}>
        <div className={styles.groupHead}>
            <span className={styles.groupTitle}>{title}</span>
            {trailing}
        </div>
        {children}
    </section>
);

const Toggle = ({ busy, on, onClick }: { busy: boolean; on: boolean; onClick: () => void }) => (
    <Button
        disabled={busy}
        ml="auto"
        onClick={onClick}
        radius="xl"
        size="compact-sm"
        variant={on ? 'filled' : 'default'}
    >
        {on ? 'On' : 'Off'}
    </Button>
);

export const BoxSettings = ({
    box,
    onClose,
    opened,
    s,
}: Props & { onClose: () => void; opened: boolean }) => {
    const v = s.voice;
    const people = v ? v.members.filter((m) => !m.bot) : [];
    return (
        <Drawer
            classNames={{ body: styles.drawerBody, content: styles.drawer }}
            onClose={onClose}
            opened={opened}
            position="right"
            size={420}
            title={<span className={styles.groupTitle}>Sour Box settings</span>}
        >
            <Section
                title="Voice channel"
                trailing={
                    v && (
                        <Button
                            leftSection={<Icon icon="signOut" />}
                            ml="auto"
                            onClick={() => box.act('leave')}
                            radius="xl"
                            size="compact-sm"
                            variant="default"
                        >
                            Leave
                        </Button>
                    )
                }
            >
                {v && (
                    <Text isMuted size="xs">
                        {[
                            `In ${v.channelName || 'a voice channel'}`,
                            v.guildName,
                            v.status === 'ready' ? '' : 'connecting...',
                            people.length
                                ? people.map((m) => m.name).join(', ')
                                : 'nobody else is in it',
                        ]
                            .filter(Boolean)
                            .join(' · ')}
                    </Text>
                )}
                <ChannelPicker box={box} s={s} />
            </Section>
            <Section title="Volume">
                <VolumeRow box={box} label="Everything" layer="master" value={s.volumes.master} />
                <VolumeRow box={box} label="Music" layer="music" value={s.volumes.music} />
                <VolumeRow box={box} label="Ambience" layer="ambience" value={s.volumes.ambience} />
                <VolumeRow box={box} label="Effects" layer="sfx" value={s.volumes.sfx} />
            </Section>
            <Ears box={box} s={s} />
            <Links box={box} s={s} />
            <Watch s={s} />
            <Section
                title="D&D library"
                trailing={
                    <Button
                        leftSection={<Icon icon="add" />}
                        ml="auto"
                        onClick={() => openAddSounds('music')}
                        radius="xl"
                        size="compact-sm"
                        variant="filled"
                    >
                        Add sounds
                    </Button>
                }
            >
                <Text isMuted size="xs">
                    Sour Box&apos;s own songs and sounds, kept apart for D&amp;D: they don&apos;t
                    show up anywhere else.
                </Text>
                <ManageLibrary box={box} />
            </Section>
            <Text isMuted size="xs">
                {s.online
                    ? `Online as ${s.name}${s.fake ? ' (test mode, no Discord)' : ''}`
                    : s.installing
                      ? 'Getting ready (about a minute)...'
                      : s.error
                        ? `Offline: ${s.error}`
                        : 'Starting...'}
            </Text>
        </Drawer>
    );
};

// ---------- (0.16) "Hey Sour Box": spoken commands in the voice channel ----------
const Ears = ({ box, s }: Props) => {
    const [busy, setBusy] = useState(false);
    const e = s.ears;
    // a Hermes Music from before 3.17 has no ears
    if (!e) return null;
    const status = !e.on
        ? 'Off: Sour Box is deafened and hears nothing.'
        : e.state === 'installing'
          ? e.note || 'Getting the listening tools (once)...'
          : e.state === 'failed'
            ? `Couldn't set up: ${e.note}`
            : e.listening
              ? 'Listening: everyone in the call can say "Hey Sour Box, play ...". Nothing is recorded; it all stays on the Umbrel.'
              : s.voice
                ? 'Starting to listen...'
                : 'Ready: it listens once Sour Box is in a voice channel.';
    return (
        <Section
            title="Hey Sour Box"
            trailing={
                <Toggle
                    busy={busy}
                    on={e.on}
                    onClick={() => {
                        setBusy(true);
                        void box.ears(!e.on).finally(() => setBusy(false));
                    }}
                />
            }
        >
            <Text isMuted size="xs">
                {status}
            </Text>
            <Text isMuted size="xs">
                Say (or type with /sourbox, or by mentioning the bot): play &lt;song&gt;, play
                &lt;song&gt; by &lt;artist&gt;, queue &lt;song&gt;, pause, resume, skip, back, stop.
                Tell everyone in the call when it is listening.
            </Text>
            {e.last.slice(0, 4).map((h) => (
                <span className={styles.heard} key={h.at}>
                    {`${h.by} ${h.typed ? 'typed' : 'said'} “${h.text.replace(/^(hey )?sour box ?/i, '') || 'Hey Sour Box'}”: ${h.did}`}
                </span>
            ))}
        </Section>
    );
};

// ---------- (0.16.1) the music video's link in the chat of the voice channel ----------
const Links = ({ box, s }: Props) => {
    const [busy, setBusy] = useState(false);
    const l = s.links;
    // a Hermes Music from before 3.17.1 posts none
    if (!l) return null;
    return (
        <Section
            title="Music video links"
            trailing={
                <Toggle
                    busy={busy}
                    on={l.on}
                    onClick={() => {
                        setBusy(true);
                        void box
                            .links(!l.on)
                            .catch(() => undefined)
                            .finally(() => setBusy(false));
                    }}
                />
            }
        >
            <Text isMuted size="xs">
                {l.on
                    ? 'When a song starts, Sour Box writes the link of its music video into the chat of its voice channel (songs that have one).'
                    : 'Off: Sour Box writes nothing into the chat when a song starts.'}
            </Text>
            {l.on && !!l.note && (
                <span className={styles.failed}>
                    The last one didn&apos;t get through: {l.note}
                </span>
            )}
        </Section>
    );
};

// ---------- (0.16) the watch page: the music video of what Sour Box plays, for the call ----------
const Watch = ({ s }: { s: BotState }) => {
    const url = useHermesUrl();
    // comes with the ears (Hermes Music 3.17)
    if (!s.ears || !url) return null;
    const page = `${url}/watch/`;
    return (
        <Section
            title="Music videos in the call"
            trailing={
                <Button
                    ml="auto"
                    onClick={() => window.open(page, '_blank', 'noopener')}
                    radius="xl"
                    size="compact-sm"
                    variant="default"
                >
                    Open
                </Button>
            }
        >
            <Text isMuted size="xs">
                The watch page shows the video of the song Sour Box is playing, in step with it.
                Open it and share that window in the call (Discord&apos;s own screen share), or put
                it on a TV. Discord doesn&apos;t let bots send video themselves.
            </Text>
            <Button
                onClick={() =>
                    navigator.clipboard
                        .writeText(page)
                        .then(() => toast.success({ message: 'Watch page link copied' }))
                        .catch(() => toast.info({ message: page }))
                }
                radius="xl"
                size="compact-xs"
                variant="subtle"
                w="fit-content"
            >
                Copy its link
            </Button>
        </Section>
    );
};

// ---------- the D&D library: rename, move, delete; playlists ----------
type Manage = 'playlists' | BotKind;
const ManageLibrary = ({ box }: { box: SourBox }) => {
    const [kind, setKind] = useState<Manage>('ambience');
    const items = box.library?.items ?? [];
    return (
        <>
            <SegmentedControl
                data={[
                    { label: 'Music', value: 'music' },
                    { label: 'Lists', value: 'playlists' },
                    { label: 'Ambience', value: 'ambience' },
                    { label: 'Effects', value: 'sfx' },
                ]}
                fullWidth
                onChange={(v) => setKind(v as Manage)}
                size="xs"
                value={kind}
            />
            {kind === 'playlists' ? (
                <ManagePlaylists box={box} />
            ) : (
                <ItemRows box={box} items={items.filter((i) => i.kind === kind)} />
            )}
        </>
    );
};

const ItemRows = ({ box, items }: { box: SourBox; items: BotItem[] }) =>
    items.length ? (
        <div className={styles.list}>
            {items.map((it) => (
                <div className={styles.row} key={it.id}>
                    <div className={styles.rowText}>
                        <span className={styles.rowTitle}>{it.title}</span>
                        {it.status === 'failed' ? (
                            <span className={styles.failed}>Couldn&apos;t get it: {it.note}</span>
                        ) : it.status === 'downloading' ? (
                            <span className={styles.rowSub}>Downloading from YouTube...</span>
                        ) : (
                            <span className={styles.rowSub}>
                                {[it.artist, short(it.duration), it.by && `added by ${it.by}`]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </span>
                        )}
                    </div>
                    <ItemMenu box={box} it={it} />
                </div>
            ))}
        </div>
    ) : (
        <Text isMuted size="sm">
            Nothing here yet: use Add sounds.
        </Text>
    );

const ManagePlaylists = ({ box }: { box: SourBox }) => {
    const [open, setOpen] = useState<null | string>(null);
    const lists = box.library?.playlists ?? [];
    const byId = useMemo(
        () => new Map((box.library?.items ?? []).map((x) => [x.id, x])),
        [box.library],
    );
    const save = (body: Record<string, unknown>) => box.lib('playlist', body);
    return (
        <div className={styles.list}>
            <Button
                leftSection={<Icon icon="add" />}
                onClick={() => openNamePlaylist()}
                radius="xl"
                size="compact-sm"
                variant="default"
                w="fit-content"
            >
                New playlist
            </Button>
            {!lists.length && (
                <Text isMuted size="sm">
                    No playlists yet. Make one here, then add songs with a song&apos;s ... menu &gt;
                    Add to a playlist.
                </Text>
            )}
            {lists.map((pl) => (
                <div key={pl.id}>
                    <div className={styles.row}>
                        <button
                            className={styles.rowButton}
                            onClick={() => setOpen(open === pl.id ? null : pl.id)}
                            type="button"
                        >
                            <Icon icon={open === pl.id ? 'arrowDownS' : 'arrowRightS'} />
                            <span className={styles.rowText}>
                                <span className={styles.rowTitle}>{pl.name}</span>
                                <span className={styles.rowSub}>
                                    {pl.items.length} song{pl.items.length === 1 ? '' : 's'}
                                    {pl.by ? ` · by ${pl.by}` : ''}
                                </span>
                            </span>
                        </button>
                        <DropdownMenu position="bottom-end">
                            <DropdownMenu.Target>
                                <button
                                    aria-label="More"
                                    className={styles.mini}
                                    title="More"
                                    type="button"
                                >
                                    <Icon icon="ellipsisHorizontal" />
                                </button>
                            </DropdownMenu.Target>
                            <DropdownMenu.Dropdown>
                                <DropdownMenu.Item
                                    leftSection={<Icon icon="edit" />}
                                    onClick={() => openNamePlaylist(pl.id, pl.name)}
                                >
                                    Rename
                                </DropdownMenu.Item>
                                <DropdownMenu.Item
                                    isDanger
                                    leftSection={<Icon icon="delete" />}
                                    onClick={() => box.lib('playlist/remove', { id: pl.id })}
                                >
                                    Delete the playlist (the songs stay)
                                </DropdownMenu.Item>
                            </DropdownMenu.Dropdown>
                        </DropdownMenu>
                    </div>
                    {open === pl.id && (
                        <div className={styles.nested}>
                            {!pl.items.length && (
                                <Text isMuted size="sm">
                                    Empty: add songs with a song&apos;s ... menu &gt; Add to a
                                    playlist.
                                </Text>
                            )}
                            {pl.items.map((id, i) => {
                                const it = byId.get(id);
                                if (!it) return null;
                                return (
                                    <div className={styles.row} key={id}>
                                        <div className={styles.rowText}>
                                            <span className={styles.rowTitle}>{it.title}</span>
                                            <span className={styles.rowSub}>
                                                {short(it.duration)}
                                            </span>
                                        </div>
                                        <button
                                            aria-label="Move up"
                                            className={styles.mini}
                                            disabled={i === 0}
                                            onClick={() => {
                                                const next = [...pl.items];
                                                [next[i - 1], next[i]] = [next[i], next[i - 1]];
                                                save({ id: pl.id, items: next });
                                            }}
                                            title="Move up"
                                            type="button"
                                        >
                                            <Icon icon="arrowUp" />
                                        </button>
                                        <button
                                            aria-label="Take out of the playlist"
                                            className={styles.mini}
                                            onClick={() => save({ id: pl.id, remove: [id] })}
                                            title="Take out of the playlist"
                                            type="button"
                                        >
                                            <Icon icon="x" />
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
};
