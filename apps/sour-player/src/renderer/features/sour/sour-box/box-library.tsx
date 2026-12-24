import { closeAllModals, openModal } from '@mantine/modals';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import styles from './box.module.css';

import { getAlbumSongsById, getPlaylistSongsById } from '/@/renderer/features/player/utils';
import {
    type BotItem,
    type BotKind,
    type BotSourceSong,
    KIND_LABEL,
    type SourBox,
    time,
    useBoxAccess,
    useSourBox,
} from '/@/renderer/features/sour/sour-box/box-api';
import { useCurrentServer } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { FileButton } from '/@/shared/components/file-button/file-button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { type Song } from '/@/shared/types/domain-types';

// Sour Box's small windows (add sounds, rename, delete, playlists), its side of Request music, and the
// "Play on Sour Box" / "Copy to Sour Box" items in the menus of songs, albums and playlists.

// sound effects are short: show tenths of a second
export const short = (s: number) => (s && s < 10 ? `${s.toFixed(1)} s` : time(s));

export const KINDS: { label: string; value: BotKind }[] = [
    { label: 'Music', value: 'music' },
    { label: 'Ambience', value: 'ambience' },
    { label: 'Sound effects', value: 'sfx' },
];

// a D&D song or sound's ... menu: play next, add to a playlist, rename, move to another kind, delete
export const ItemMenu = ({ box, it }: { box: SourBox; it: BotItem }) => (
    <DropdownMenu position="bottom-end">
        <DropdownMenu.Target>
            <button aria-label="More" className={styles.mini} title="More" type="button">
                <Icon icon="ellipsisHorizontal" />
            </button>
        </DropdownMenu.Target>
        <DropdownMenu.Dropdown>
            {it.status === 'ready' && it.kind === 'music' && (
                <>
                    <DropdownMenu.Item
                        disabled={!box.state?.voice}
                        leftSection={<Icon icon="mediaPlayNext" />}
                        onClick={() => box.act('enqueue', { ids: [it.id], next: true })}
                    >
                        Play next
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                        leftSection={<Icon icon="playlistAdd" />}
                        onClick={() => openAddToPlaylist([it.id])}
                    >
                        Add to a playlist
                    </DropdownMenu.Item>
                </>
            )}
            <DropdownMenu.Item leftSection={<Icon icon="edit" />} onClick={() => openRename(it)}>
                Rename
            </DropdownMenu.Item>
            {KINDS.filter((k) => k.value !== it.kind).map((k) => (
                <DropdownMenu.Item
                    key={k.value}
                    leftSection={<Icon icon="arrowRight" />}
                    onClick={() => box.lib('edit', { id: it.id, kind: k.value })}
                >
                    Move to {k.label}
                </DropdownMenu.Item>
            ))}
            <DropdownMenu.Divider />
            <DropdownMenu.Item
                isDanger
                leftSection={<Icon icon="delete" />}
                onClick={() => openDelete(it)}
            >
                Delete
            </DropdownMenu.Item>
        </DropdownMenu.Dropdown>
    </DropdownMenu>
);

const SEARCH_HINT: Record<BotKind, string> = {
    ambience: 'What to search for (rain, tavern, campfire...) or a YouTube link',
    music: 'A song and artist, or a YouTube or Spotify song link',
    sfx: 'What to search for (sword clash, door creak, thunder...) or a YouTube link',
};

// adding to Sour Box: a link or words (Hermes Music gets it from YouTube), or files from this device.
// `embedded`: inside Request music, which stays open (Sour Box's own window closes)
const AddSounds = ({ embedded, start }: { embedded?: boolean; start: BotKind }) => {
    const box = useSourBox(false);
    const [kind, setKind] = useState<BotKind>(start);
    const [link, setLink] = useState('');
    const [name, setName] = useState('');
    const [busy, setBusy] = useState('');
    const uploadFiles = async (files: File[]) => {
        let done = 0;
        for (const [i, f] of files.entries()) {
            setBusy(`Uploading ${i + 1} of ${files.length}: ${f.name}`);
            try {
                await box.upload(f, kind);
                done++;
            } catch (e) {
                toast.error({ message: `${f.name}: ${(e as Error).message}` });
            }
        }
        setBusy('');
        if (done) {
            toast.success({
                message: `Added ${done} to Sour Box's ${KIND_LABEL[kind].toLowerCase()}`,
            });
            if (!embedded) closeAllModals();
        }
    };
    const fromYouTube = async () => {
        if (!link.trim()) return;
        setBusy('Asking Hermes Music...');
        try {
            await box.lib('youtube', { kind, title: name.trim(), url: link.trim() });
            toast.info({
                message: `Getting it for Sour Box's ${KIND_LABEL[kind].toLowerCase()}: it shows up on the Sour Box page when it's ready.`,
            });
            setLink('');
            setName('');
            if (!embedded) closeAllModals();
        } catch {
            // the error is shown
        } finally {
            setBusy('');
        }
    };
    return (
        <Stack gap="md">
            <SegmentedControl
                data={KINDS}
                fullWidth
                onChange={(v) => setKind(v as BotKind)}
                value={kind}
            />
            <Text isMuted size="xs">
                {kind === 'music'
                    ? 'Songs for the queue and playlists.'
                    : kind === 'ambience'
                      ? 'Loops that play under the music (rain, a tavern, a campfire...). From YouTube, the first hour is kept.'
                      : 'Short sounds played once on top of everything (a door, swords, thunder...).'}
            </Text>
            <Stack gap={6}>
                <Group gap="xs" wrap="nowrap">
                    <TextInput
                        flex={1}
                        onChange={(e) => setLink(e.currentTarget.value)}
                        onKeyDown={(e) => e.key === 'Enter' && fromYouTube()}
                        placeholder={SEARCH_HINT[kind]}
                        value={link}
                    />
                    <Button
                        disabled={!!busy || !link.trim()}
                        onClick={fromYouTube}
                        variant="filled"
                    >
                        {embedded ? 'Get it' : 'Download'}
                    </Button>
                </Group>
                <TextInput
                    onChange={(e) => setName(e.currentTarget.value)}
                    placeholder="Name it (optional)"
                    size="xs"
                    value={name}
                />
            </Stack>
            <Group gap="xs">
                <FileButton
                    accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac,.webm,.weba"
                    multiple
                    onChange={(files) => files && files.length && uploadFiles(files)}
                >
                    {(props) => (
                        <Button
                            {...props}
                            disabled={!!busy}
                            leftSection={<Icon icon="upload" />}
                            size="compact-sm"
                            variant="default"
                        >
                            Or upload sound files
                        </Button>
                    )}
                </FileButton>
            </Group>
            {busy && (
                <Text isMuted size="sm">
                    {busy}
                </Text>
            )}
        </Stack>
    );
};

// Request music's Sour Box side: what was asked lately and how it's going
const BoxRecent = () => {
    const box = useSourBox();
    const recent = [...(box.library?.items ?? [])].sort((a, b) => b.added - a.added).slice(0, 8);
    if (!recent.length) return null;
    return (
        <Stack gap={4}>
            <Text fw={700} size="sm">
                Lately for Sour Box
            </Text>
            <div className={styles.list}>
                {recent.map((it) => (
                    <div className={styles.row} key={it.id}>
                        <div className={styles.rowText}>
                            <span className={styles.rowTitle}>{it.title}</span>
                            <span className={styles.rowSub}>
                                {KIND_LABEL[it.kind]}
                                {it.by ? ` - by ${it.by}` : ''}
                            </span>
                        </div>
                        <span className={it.status === 'failed' ? styles.failed : styles.rowSub}>
                            {it.status === 'downloading'
                                ? 'getting it...'
                                : it.status === 'failed'
                                  ? `failed: ${it.note}`
                                  : 'ready'}
                        </span>
                    </div>
                ))}
            </div>
        </Stack>
    );
};

// Request music > Sour Box: everything here goes only to Sour Box, never to the library
export const BoxRequest = () => (
    <Stack gap="md">
        <Text isMuted size="xs">
            For Sour Box only: it lands in its D&amp;D library and never in the music library, so
            ambience and sound effects stay out of everything else.
        </Text>
        <AddSounds embedded start="music" />
        <BoxRecent />
    </Stack>
);

export const openAddSounds = (kind: BotKind) =>
    openModal({ children: <AddSounds start={kind} />, title: 'Add sounds to Sour Box' });

const Rename = ({ it }: { it: BotItem }) => {
    const box = useSourBox(false);
    const [title, setTitle] = useState(it.title);
    const save = async () => {
        if (!title.trim()) return;
        await box.lib('edit', { id: it.id, title: title.trim() }).catch(() => undefined);
        closeAllModals();
    };
    return (
        <Stack gap="sm">
            <TextInput
                autoFocus
                onChange={(e) => setTitle(e.currentTarget.value)}
                onKeyDown={(e) => e.key === 'Enter' && save()}
                value={title}
            />
            <Group justify="flex-end">
                <Button onClick={save} variant="filled">
                    Save
                </Button>
            </Group>
        </Stack>
    );
};
const openRename = (it: BotItem) => openModal({ children: <Rename it={it} />, title: 'Rename' });

const Delete = ({ it }: { it: BotItem }) => {
    const box = useSourBox(false);
    return (
        <Stack gap="md">
            <Text>
                Delete {it.title} from Sour Box? It&apos;s only Sour Box&apos;s copy: songs stay in
                the music library.
            </Text>
            <Group justify="flex-end">
                <Button onClick={() => closeAllModals()} variant="default">
                    Cancel
                </Button>
                <Button
                    color="red"
                    onClick={async () => {
                        await box.lib('remove', { id: it.id }).catch(() => undefined);
                        closeAllModals();
                    }}
                    variant="filled"
                >
                    Delete
                </Button>
            </Group>
        </Stack>
    );
};
const openDelete = (it: BotItem) => openModal({ children: <Delete it={it} />, title: 'Delete' });

const NamePlaylist = ({ id, name }: { id?: string; name?: string }) => {
    const box = useSourBox(false);
    const [value, setValue] = useState(name || '');
    const save = async () => {
        if (!value.trim()) return;
        await box.lib('playlist', { id, name: value.trim() }).catch(() => undefined);
        closeAllModals();
    };
    return (
        <Stack gap="sm">
            <TextInput
                autoFocus
                onChange={(e) => setValue(e.currentTarget.value)}
                onKeyDown={(e) => e.key === 'Enter' && save()}
                placeholder="Tavern night, Boss fight..."
                value={value}
            />
            <Group justify="flex-end">
                <Button onClick={save} variant="filled">
                    {id ? 'Rename' : 'Make it'}
                </Button>
            </Group>
        </Stack>
    );
};
export const openNamePlaylist = (id?: string, name?: string) =>
    openModal({
        children: <NamePlaylist id={id} name={name} />,
        title: id ? 'Rename the playlist' : 'New playlist',
    });

const AddToPlaylist = ({ ids }: { ids: string[] }) => {
    const box = useSourBox();
    const lists = box.library?.playlists ?? [];
    const [pick, setPick] = useState<null | string>(lists[0]?.id ?? '');
    const [name, setName] = useState('');
    const add = async () => {
        await box
            .lib(
                'playlist',
                pick ? { add: ids, id: pick } : { add: ids, name: name.trim() || 'New playlist' },
            )
            .catch(() => undefined);
        closeAllModals();
    };
    return (
        <Stack gap="sm">
            <Select
                data={[
                    ...lists.map((pl) => ({ label: pl.name, value: pl.id })),
                    { label: 'A new playlist...', value: '' },
                ]}
                onChange={setPick}
                value={pick}
            />
            {!pick && (
                <TextInput
                    onChange={(e) => setName(e.currentTarget.value)}
                    placeholder="Its name"
                    value={name}
                />
            )}
            <Group justify="flex-end">
                <Button onClick={add} variant="filled">
                    Add
                </Button>
            </Group>
        </Stack>
    );
};
export const openAddToPlaylist = (ids: string[]) =>
    openModal({ children: <AddToPlaylist ids={ids} />, title: 'Add to a playlist' });

// ---------- songs, albums and playlists anywhere in Sour Player -> Sour Box ----------
// (0.17) with Navidrome's ids: Sour Box shows Navidrome's own cover and links the album
export const asSource = (s: Song): BotSourceSong => ({
    album: s.album || '',
    albumId: s.albumId || undefined,
    artist: s.artistName || s.albumArtistName || '',
    duration: Math.round((s.duration || 0) / 1000),
    imageId: s.imageId || undefined,
    path: s.path || '',
    songId: s.id || undefined,
    title: s.name,
});

const songsOf = async (
    from: { albumIds?: string[]; playlistIds?: string[]; songs?: Song[] },
    queryClient: QueryClient,
    serverId: string,
) => {
    let list: Song[] = from.songs ?? [];
    if (from.albumIds?.length)
        list = (await getAlbumSongsById({ id: from.albumIds, queryClient, serverId })).items;
    if (from.playlistIds?.length) {
        list = [];
        for (const id of from.playlistIds)
            list.push(...(await getPlaylistSongsById({ id, queryClient, serverId })).items);
    }
    return list;
};

const CopyToBox = ({
    albumIds,
    count,
    playlistIds,
    songs,
}: {
    albumIds?: string[];
    count: number;
    playlistIds?: string[];
    songs?: Song[];
}) => {
    const box = useSourBox();
    const qc = useQueryClient();
    const serverId = useCurrentServer()?.id || '';
    const lists = box.library?.playlists ?? [];
    const [kind, setKind] = useState<BotKind>('music');
    const [pick, setPick] = useState<null | string>('none');
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const copy = async () => {
        setBusy(true);
        try {
            const list = await songsOf({ albumIds, playlistIds, songs }, qc, serverId);
            let playlist: string | undefined;
            if (kind === 'music' && pick === 'new') {
                playlist = (await box.lib('playlist', { name: name.trim() || 'New playlist' }))
                    ?.playlist;
            } else if (kind === 'music' && pick && pick !== 'none') playlist = pick;
            const r = await box.lib('copy', { kind, playlist, songs: list.map(asSource) });
            toast.success({
                message: `Copied ${r?.added ?? 0} song${r?.added === 1 ? '' : 's'} to Sour Box (${KIND_LABEL[kind]})`,
            });
            closeAllModals();
        } catch {
            // the error is shown
        } finally {
            setBusy(false);
        }
    };
    return (
        <Stack gap="md">
            <Text size="sm">
                Sour Box gets its own copy{count === 1 ? '' : 'ies'} for its D&amp;D library:{' '}
                {count === 1 ? 'it stays' : 'they stay'} in your library as{' '}
                {count === 1 ? 'it is' : 'they are'}. To just play {count === 1 ? 'it' : 'them'},
                use Play on Sour Box instead.
            </Text>
            <SegmentedControl
                data={KINDS}
                fullWidth
                onChange={(v) => setKind(v as BotKind)}
                value={kind}
            />
            {kind === 'music' && (
                <>
                    <Select
                        data={[
                            { label: "Don't add to a playlist", value: 'none' },
                            ...lists.map((pl) => ({ label: `Add to ${pl.name}`, value: pl.id })),
                            { label: 'Add to a new playlist...', value: 'new' },
                        ]}
                        onChange={setPick}
                        value={pick}
                    />
                    {pick === 'new' && (
                        <TextInput
                            onChange={(e) => setName(e.currentTarget.value)}
                            placeholder="Playlist name (Tavern night, Boss fight...)"
                            value={name}
                        />
                    )}
                </>
            )}
            <Group justify="flex-end">
                <Button loading={busy} onClick={copy} variant="filled">
                    Copy
                </Button>
            </Group>
        </Stack>
    );
};

// ---------- (0.16.1) "Play on Sour Box" / "Queue on Sour Box": from where the songs are, no copy ----------
export const PlayOnBoxAction = ({
    albumIds,
    playlistIds,
    songs,
}: {
    albumIds?: string[];
    playlistIds?: string[];
    songs?: Song[];
}) => {
    const allowed = useBoxAccess();
    const box = useSourBox(false);
    const qc = useQueryClient();
    const serverId = useCurrentServer()?.id || '';
    const count = songs?.length ?? albumIds?.length ?? playlistIds?.length ?? 0;
    if (!allowed || !count) return null;
    const send = async (action: 'enqueueSongs' | 'playSongs') => {
        try {
            const list = await songsOf({ albumIds, playlistIds, songs }, qc, serverId);
            if (!list.length) return;
            await box.act(action, { songs: list.map(asSource) });
            const what = list.length === 1 ? list[0].name : `${list.length} songs`;
            toast.success({
                message:
                    action === 'playSongs'
                        ? `Sour Box plays ${what}`
                        : `In Sour Box's queue: ${what}`,
            });
        } catch {
            // the error is shown
        }
    };
    return (
        <>
            <ContextMenu.Item leftIcon="bot" onSelect={() => void send('playSongs')}>
                Play on Sour Box
            </ContextMenu.Item>
            <ContextMenu.Item leftIcon="bot" onSelect={() => void send('enqueueSongs')}>
                Queue on Sour Box
            </ContextMenu.Item>
        </>
    );
};

export const CopyToBoxAction = ({
    albumIds,
    playlistIds,
    songs,
}: {
    albumIds?: string[];
    playlistIds?: string[];
    songs?: Song[];
}) => {
    const allowed = useBoxAccess();
    const count = songs?.length ?? albumIds?.length ?? playlistIds?.length ?? 0;
    if (!allowed || !count) return null;
    const what = songs
        ? count === 1
            ? songs[0].name
            : `${count} songs`
        : albumIds
          ? count === 1
              ? 'this album'
              : `${count} albums`
          : count === 1
            ? 'this playlist'
            : `${count} playlists`;
    return (
        <ContextMenu.Item
            leftIcon="bot"
            onSelect={() =>
                openModal({
                    children: (
                        <CopyToBox
                            albumIds={albumIds}
                            count={songs ? count : 2}
                            playlistIds={playlistIds}
                            songs={songs}
                        />
                    ),
                    title: `Copy ${what} to Sour Box`,
                })
            }
        >
            Copy to Sour Box
        </ContextMenu.Item>
    );
};
