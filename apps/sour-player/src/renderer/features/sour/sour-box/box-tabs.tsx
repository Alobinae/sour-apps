import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { type ComponentProps, type ReactNode, useRef, useState } from 'react';

import styles from './box.module.css';

import {
    type BotItem,
    type BotLibSong,
    type BotState,
    BOX_API,
    hasCovers,
    type SourBox,
    time,
    UPDATE_HERMES,
} from '/@/renderer/features/sour/sour-box/box-api';
import { BoxArt } from '/@/renderer/features/sour/sour-box/box-art';
import { ItemMenu, openAddSounds, short } from '/@/renderer/features/sour/sour-box/box-library';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';
import { Popover } from '/@/shared/components/popover/popover';
import { Slider } from '/@/shared/components/slider/slider';
import { toast } from '/@/shared/components/toast/toast';

// Under the hero: Music (find songs to play, from the music library or the D&D library), Sounds (the
// ambience and sound effects, one soundboard) and Up next (the queue).

type IconName = ComponentProps<typeof Icon>['icon'];
interface Props {
    box: SourBox;
    s: BotState;
}
type Tab = 'music' | 'queue' | 'sounds';

export const BoxTabs = ({ box, s }: Props) => {
    const [tab, setTab] = useState<Tab>('music');
    const upNext = s.music.queue.length;
    const tabs: { count?: number; icon: IconName; label: string; value: Tab }[] = [
        { icon: 'itemSong', label: 'Music', value: 'music' },
        { icon: 'waves', label: 'Sounds', value: 'sounds' },
        { count: upNext, icon: 'queue', label: 'Up next', value: 'queue' },
    ];
    return (
        <section className={styles.section}>
            <div className={styles.tabs} role="tablist">
                {tabs.map((t) => (
                    <button
                        aria-selected={tab === t.value}
                        className={clsx(styles.tab, tab === t.value && styles.tabOn)}
                        key={t.value}
                        onClick={() => setTab(t.value)}
                        role="tab"
                        type="button"
                    >
                        <Icon icon={t.icon} />
                        {t.label}
                        {!!t.count && <span className={styles.count}>{t.count}</span>}
                    </button>
                ))}
            </div>
            {tab === 'music' ? (
                <MusicPanel box={box} s={s} />
            ) : tab === 'sounds' ? (
                <SoundsPanel box={box} s={s} />
            ) : (
                <QueuePanel box={box} s={s} />
            )}
        </section>
    );
};

const Empty = ({ children, icon }: { children: ReactNode; icon: IconName }) => (
    <div className={styles.empty}>
        <Icon icon={icon} size="xl" />
        <span>{children}</span>
    </div>
);

// ---------- Music ----------
// which of the two the page shows is remembered on this device (the key is from the Discord Bot tab)
const WHICH = 'sour-bot-library';
type Which = 'dnd' | 'sour';
const startWhich = (): Which => {
    try {
        return localStorage.getItem(WHICH) === 'dnd' ? 'dnd' : 'sour';
    } catch {
        return 'sour';
    }
};

const MusicPanel = ({ box, s }: Props) => {
    const [which, setWhich] = useState<Which>(startWhich);
    const [q, setQ] = useState('');
    const pick = (next: Which) => {
        setWhich(next);
        try {
            localStorage.setItem(WHICH, next);
        } catch {
            // remembered until the page closes then
        }
    };
    return (
        <div className={styles.panel}>
            <div className={styles.panelHead}>
                <div aria-label="Where the songs come from" className={styles.seg} role="group">
                    <button
                        aria-pressed={which === 'sour'}
                        className={clsx(styles.segBtn, which === 'sour' && styles.segOn)}
                        onClick={() => pick('sour')}
                        title="Every song in the music library, played from where it is"
                        type="button"
                    >
                        Music library
                    </button>
                    <button
                        aria-pressed={which === 'dnd'}
                        className={clsx(styles.segBtn, which === 'dnd' && styles.segOn)}
                        onClick={() => pick('dnd')}
                        title="Sour Box's own songs and playlists, kept apart for D&D"
                        type="button"
                    >
                        D&amp;D
                    </button>
                </div>
                <label className={styles.search}>
                    <Icon icon="search" />
                    <input
                        onChange={(e) => setQ(e.currentTarget.value)}
                        placeholder={
                            which === 'sour'
                                ? 'Find a song, an artist or an album'
                                : 'Find in the D&D library'
                        }
                        type="search"
                        value={q}
                    />
                </label>
                {which === 'dnd' && (
                    <button
                        className={styles.pill}
                        onClick={() => openAddSounds('music')}
                        type="button"
                    >
                        <Icon icon="add" />
                        Add sounds
                    </button>
                )}
            </div>
            {which === 'sour' ? (
                <LibrarySource box={box} q={q} s={s} />
            ) : (
                <DndSource box={box} q={q} s={s} />
            )}
        </div>
    );
};

interface AlbumGroup {
    album: string;
    art?: string;
    artist: string;
    key: string;
    songs: BotLibSong[];
}

// the search's songs, one album at a time (in the order the best song of each came)
const byAlbum = (songs: BotLibSong[]) => {
    const groups = new Map<string, AlbumGroup>();
    for (const x of songs) {
        const key = x.albumKey || `${x.album}\u0000${x.albumArtist || x.artist}`;
        const g = groups.get(key);
        if (g) g.songs.push(x);
        else
            groups.set(key, {
                album: x.album,
                art: x.art,
                artist: x.albumArtist || x.artist,
                key,
                songs: [x],
            });
    }
    for (const g of groups.values()) {
        if (!g.songs[0].albumArtist && g.songs.some((x) => x.artist !== g.songs[0].artist))
            g.artist = 'Various artists';
    }
    return [...groups.values()];
};

// (0.16.1) the music library: every song, played from where it is (nothing is copied)
const LibrarySource = ({ box, q, s }: Props & { q: string }) => {
    const [asked] = useDebouncedValue(q.trim(), 300);
    // a Hermes Music from before 3.17.1 can't do this (it doesn't say "links" either)
    const old = !s.links;
    const search = box.search;
    const found = useQuery({
        enabled: !old && asked.length > 1,
        queryFn: () => search(asked),
        queryKey: ['sour-box', 'songs', box.base, asked],
        retry: false,
        staleTime: 60000,
    });
    if (old) {
        return (
            <Empty icon="warn">
                {`Update Hermes Music to play the music library's songs here (${UPDATE_HERMES}).`}
            </Empty>
        );
    }
    if (asked.length < 2) {
        return (
            <Empty icon="search">
                Find a song, an artist or an album: Sour Box plays it from where it is, nothing is
                copied. The menu of any song, album or playlist has Play on Sour Box too, and
                &quot;Hey Sour Box, play ...&quot; finds these songs as well.
            </Empty>
        );
    }
    if (found.isError) {
        return <span className={styles.failed}>{(found.error as Error).message}</span>;
    }
    const songs = found.data ?? [];
    if (found.isSuccess && !songs.length) {
        return <Empty icon="search">Nothing in the library fits “{asked}”.</Empty>;
    }
    const voice = !!s.voice;
    return (
        <div className={styles.albums}>
            {byAlbum(songs).map((a) => (
                <div className={styles.album} key={a.key}>
                    <BoxArt className={styles.albumArt} icon="album" item={{ art: a.art }} />
                    <div className={styles.albumBody}>
                        <div className={styles.albumHead}>
                            <div className={styles.rowText}>
                                <span className={styles.albumName}>
                                    {a.album || 'Unknown album'}
                                </span>
                                <span className={styles.sub}>
                                    {[
                                        a.artist,
                                        `${a.songs.length} song${a.songs.length === 1 ? '' : 's'}`,
                                    ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                </span>
                            </div>
                            <button
                                className={styles.pillAccent}
                                disabled={!voice}
                                onClick={() =>
                                    box.act('play', { ids: a.songs.map((x) => x.id), start: 0 })
                                }
                                title={voice ? 'Play these songs' : 'Join a voice channel first'}
                                type="button"
                            >
                                <Icon icon="mediaPlay" />
                                Play
                            </button>
                            <button
                                aria-label="Queue these songs"
                                className={styles.mini}
                                disabled={!voice}
                                onClick={() =>
                                    box.act('enqueue', { ids: a.songs.map((x) => x.id) })
                                }
                                title="Queue these songs"
                                type="button"
                            >
                                <Icon icon="mediaPlayLast" />
                            </button>
                        </div>
                        <div className={styles.list}>
                            {a.songs.map((x) => (
                                <LibRow
                                    box={box}
                                    groupArtist={a.artist}
                                    key={x.id}
                                    song={x}
                                    voice={voice}
                                />
                            ))}
                        </div>
                    </div>
                </div>
            ))}
        </div>
    );
};

const LibRow = ({
    box,
    groupArtist,
    song,
    voice,
}: {
    box: SourBox;
    groupArtist: string;
    song: BotLibSong;
    voice: boolean;
}) => (
    <div className={styles.row}>
        <div className={styles.rowText}>
            <span className={styles.rowTitle}>{song.title}</span>
            {song.artist && song.artist !== groupArtist && (
                <span className={styles.rowSub}>{song.artist}</span>
            )}
        </div>
        <button
            aria-label="Play"
            className={styles.mini}
            disabled={!voice}
            onClick={() => box.act('play', { ids: [song.id], start: 0 })}
            title="Play"
            type="button"
        >
            <Icon icon="mediaPlay" />
        </button>
        <button
            aria-label="Queue"
            className={styles.mini}
            disabled={!voice}
            onClick={() => box.act('enqueue', { ids: [song.id] })}
            title="Queue"
            type="button"
        >
            <Icon icon="mediaPlayLast" />
        </button>
        <DropdownMenu position="bottom-end">
            <DropdownMenu.Target>
                <button aria-label="More" className={styles.mini} title="More" type="button">
                    <Icon icon="ellipsisHorizontal" />
                </button>
            </DropdownMenu.Target>
            <DropdownMenu.Dropdown>
                <DropdownMenu.Item
                    disabled={!voice}
                    leftSection={<Icon icon="mediaPlayNext" />}
                    onClick={() => box.act('enqueue', { ids: [song.id], next: true })}
                >
                    Play next
                </DropdownMenu.Item>
                <DropdownMenu.Item
                    leftSection={<Icon icon="library" />}
                    onClick={() =>
                        void box
                            .lib('copy', {
                                kind: 'music',
                                songs: [
                                    {
                                        album: song.album,
                                        artist: song.artist,
                                        duration: 0,
                                        path: '',
                                        title: song.title,
                                    },
                                ],
                            })
                            .then(() =>
                                toast.success({
                                    message: `${song.title} has a copy in the D&D library now`,
                                }),
                            )
                            .catch(() => undefined)
                    }
                >
                    Copy to the D&amp;D library
                </DropdownMenu.Item>
            </DropdownMenu.Dropdown>
        </DropdownMenu>
    </div>
);

const matches = (it: BotItem, q: string) =>
    !q || `${it.title} ${it.artist} ${it.album}`.toLowerCase().includes(q.toLowerCase());

// the D&D library's songs and playlists
const DndSource = ({ box, q, s }: Props & { q: string }) => {
    const voice = !!s.voice;
    // (0.17) a D&D song's cover: from the file, or from the folder it was copied from
    const covers = hasCovers(s);
    const want = q.trim();
    const music = (box.library?.items ?? []).filter((i) => i.kind === 'music' && matches(i, want));
    const ready = music.filter((i) => i.status === 'ready');
    const lists = (box.library?.playlists ?? []).filter(
        (pl) => !want || pl.name.toLowerCase().includes(want.toLowerCase()),
    );
    if (!box.library) return <Empty icon="hourglass">Asking Hermes Music...</Empty>;
    if (!music.length && !lists.length) {
        return (
            <Empty icon="swords">
                {want
                    ? `Nothing in the D&D library fits “${want}”.`
                    : 'No D&D music yet. Use Add sounds, or a song, album or playlist’s menu anywhere: Copy to Sour Box.'}
            </Empty>
        );
    }
    return (
        <div className={styles.panel}>
            {lists.length > 0 && (
                <div className={styles.shelf}>
                    {lists.map((pl) => (
                        <div className={styles.card} key={pl.id}>
                            <div className={styles.cardIcon}>
                                <Icon icon="playlist" size="lg" />
                            </div>
                            <span className={styles.cardTitle}>{pl.name}</span>
                            <span className={styles.sub}>
                                {pl.items.length} song{pl.items.length === 1 ? '' : 's'}
                                {pl.by ? ` · by ${pl.by}` : ''}
                            </span>
                            <div className={styles.cardActions}>
                                <button
                                    className={styles.pillAccent}
                                    disabled={!voice || !pl.items.length}
                                    onClick={() => box.act('playlist', { id: pl.id })}
                                    type="button"
                                >
                                    <Icon icon="mediaPlay" />
                                    Play
                                </button>
                                <button
                                    aria-label="Shuffle"
                                    className={styles.mini}
                                    disabled={!voice || !pl.items.length}
                                    onClick={() =>
                                        box.act('playlist', { id: pl.id, shuffle: true })
                                    }
                                    title="Shuffle"
                                    type="button"
                                >
                                    <Icon icon="mediaShuffle" />
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            )}
            {music.length > 0 && (
                <div className={styles.list}>
                    {music.map((it) => (
                        <div className={styles.row} key={it.id}>
                            <BoxArt
                                className={styles.thumb}
                                icon="swords"
                                item={
                                    covers && it.status === 'ready'
                                        ? { art: `${BOX_API}/art?id=${encodeURIComponent(it.id)}` }
                                        : null
                                }
                            />
                            <div className={styles.rowText}>
                                <span className={styles.rowTitle}>{it.title}</span>
                                {it.status === 'failed' ? (
                                    <span className={styles.failed}>
                                        Couldn&apos;t get it: {it.note}
                                    </span>
                                ) : it.status === 'downloading' ? (
                                    <span className={styles.rowSub}>
                                        Downloading from YouTube...
                                    </span>
                                ) : (
                                    <span className={styles.rowSub}>
                                        {[it.artist, it.album, short(it.duration)]
                                            .filter(Boolean)
                                            .join(' · ')}
                                    </span>
                                )}
                            </div>
                            {it.status === 'ready' && (
                                <>
                                    <button
                                        aria-label="Play"
                                        className={styles.mini}
                                        disabled={!voice}
                                        onClick={() =>
                                            box.act('play', {
                                                ids: ready.map((x) => x.id),
                                                start: ready.indexOf(it),
                                            })
                                        }
                                        title="Play (and the ones after it)"
                                        type="button"
                                    >
                                        <Icon icon="mediaPlay" />
                                    </button>
                                    <button
                                        aria-label="Queue"
                                        className={styles.mini}
                                        disabled={!voice}
                                        onClick={() => box.act('enqueue', { ids: [it.id] })}
                                        title="Queue"
                                        type="button"
                                    >
                                        <Icon icon="mediaPlayLast" />
                                    </button>
                                </>
                            )}
                            <ItemMenu box={box} it={it} />
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

// ---------- Sounds: ambience (loops under the music) and sound effects (played once on top) ----------
const SoundsPanel = ({ box, s }: Props) => {
    const items = box.library?.items ?? [];
    const ambience = items.filter((i) => i.kind === 'ambience' && i.status === 'ready');
    const sfx = items.filter((i) => i.kind === 'sfx' && i.status === 'ready');
    const on = new Map(s.ambience.map((a) => [a.id, a]));
    const playing = new Set(s.sfx.map((x) => x.id));
    const voice = !!s.voice;
    return (
        <div className={styles.panel}>
            <div className={styles.panelHead}>
                <h3 className={styles.sectionTitle}>Ambience</h3>
                <span className={styles.sub}>loops under the music</span>
                <span className={styles.grow} />
                {s.ambience.length > 0 && (
                    <button
                        className={styles.pill}
                        onClick={() => box.act('ambienceOff')}
                        type="button"
                    >
                        All off
                    </button>
                )}
                <button
                    className={styles.pill}
                    onClick={() => openAddSounds('ambience')}
                    type="button"
                >
                    <Icon icon="add" />
                    Add sounds
                </button>
            </div>
            {ambience.length ? (
                <div className={styles.board}>
                    {ambience.map((it) => (
                        <AmbienceTile
                            box={box}
                            it={it}
                            key={it.id}
                            voice={voice}
                            volume={on.get(it.id)?.volume}
                        />
                    ))}
                </div>
            ) : (
                <Empty icon="waves">
                    No ambience yet: add rain, a tavern, wind in the trees... with Add sounds.
                </Empty>
            )}
            <div className={styles.panelHead}>
                <h3 className={styles.sectionTitle}>Sound effects</h3>
                <span className={styles.sub}>played once, on top of everything</span>
                <span className={styles.grow} />
                {s.sfx.length > 0 && (
                    <button
                        className={styles.pill}
                        onClick={() => box.act('stopSfx')}
                        type="button"
                    >
                        Stop sounds
                    </button>
                )}
            </div>
            {sfx.length ? (
                <div className={styles.board}>
                    {sfx.map((it) => (
                        <button
                            className={clsx(styles.pad, playing.has(it.id) && styles.padOn)}
                            disabled={!voice}
                            key={it.id}
                            onClick={() => box.act('sfx', { id: it.id })}
                            title={voice ? 'Play it' : 'Join a voice channel first'}
                            type="button"
                        >
                            <span className={styles.padKind}>
                                <Icon icon="swords" size="sm" />
                                {short(it.duration)}
                            </span>
                            <span className={styles.padTitle}>{it.title}</span>
                        </button>
                    ))}
                </div>
            ) : (
                <Empty icon="swords">
                    No sound effects yet: add a door creak, a sword clash, thunder... with Add
                    sounds.
                </Empty>
            )}
        </div>
    );
};

// an ambience tile: tap fades it in or out; right-click or hold for its own volume (while it's on)
const AmbienceTile = ({
    box,
    it,
    voice,
    volume,
}: {
    box: SourBox;
    it: BotItem;
    voice: boolean;
    volume?: number;
}) => {
    const [open, setOpen] = useState(false);
    const hold = useRef<number>(0);
    const held = useRef(false);
    const isOn = volume !== undefined;
    const startHold = () => {
        held.current = false;
        window.clearTimeout(hold.current);
        if (!isOn) return;
        hold.current = window.setTimeout(() => {
            held.current = true;
            setOpen(true);
        }, 550);
    };
    const endHold = () => window.clearTimeout(hold.current);
    return (
        <Popover onChange={setOpen} opened={open && isOn} position="top" width={220} withArrow>
            <Popover.Target>
                <button
                    className={clsx(styles.pad, isOn && styles.padOn)}
                    disabled={!voice}
                    onClick={() => {
                        if (held.current) {
                            held.current = false;
                            return;
                        }
                        box.act('ambience', { id: it.id, on: !isOn });
                    }}
                    onContextMenu={(e) => {
                        if (!isOn) return;
                        e.preventDefault();
                        setOpen(true);
                    }}
                    onPointerCancel={endHold}
                    onPointerDown={startHold}
                    onPointerLeave={endHold}
                    onPointerUp={endHold}
                    title={
                        !voice
                            ? 'Join a voice channel first'
                            : isOn
                              ? 'Fade it out (right-click or hold: its volume)'
                              : 'Fade it in'
                    }
                    type="button"
                >
                    <span className={styles.padKind}>
                        <Icon icon="waves" size="sm" />
                        {isOn ? `on · ${Math.round((volume ?? 0) * 100)}%` : 'off'}
                    </span>
                    <span className={styles.padTitle}>{it.title}</span>
                </button>
            </Popover.Target>
            <Popover.Dropdown>
                <div className={styles.popStack}>
                    <span className={styles.sub}>{it.title}</span>
                    <Slider
                        defaultValue={volume ?? 0.5}
                        key={volume}
                        label={(v) => `${Math.round(v * 100)}%`}
                        max={1.5}
                        min={0}
                        onChangeEnd={(v) => box.act('ambience', { id: it.id, volume: v })}
                        size="xs"
                        step={0.05}
                    />
                </div>
            </Popover.Dropdown>
        </Popover>
    );
};

// ---------- Up next: the queue ----------
const QueuePanel = ({ box, s }: Props) => {
    const m = s.music;
    const voice = !!s.voice;
    if (!m.queue.length) {
        return <Empty icon="queue">Nothing in the queue: pick songs in Music.</Empty>;
    }
    return (
        <div className={styles.panel}>
            <div className={styles.panelHead}>
                <span className={styles.sub}>
                    {m.queue.length} song{m.queue.length === 1 ? '' : 's'}
                </span>
                <span className={styles.grow} />
                <button className={styles.pill} onClick={() => box.act('clear')} type="button">
                    Clear the rest
                </button>
            </div>
            <div className={styles.list}>
                {m.queue.map((t, i) => (
                    <div
                        className={clsx(styles.row, i === m.index && styles.rowNow)}
                        key={`${t.id}-${i}`}
                    >
                        <button
                            className={styles.rowButton}
                            disabled={!voice}
                            onClick={() => box.act('jump', { args: { index: i } })}
                            title="Play this one now"
                            type="button"
                        >
                            <BoxArt
                                className={styles.thumb}
                                icon={t.src === 'dnd' ? 'swords' : 'itemSong'}
                                item={t}
                            />
                            <span className={styles.rowText}>
                                <span className={styles.rowTitle}>{t.title}</span>
                                <span className={styles.rowSub}>
                                    {[t.artist, t.album].filter(Boolean).join(' · ')}
                                </span>
                            </span>
                            <span className={styles.rowSub}>{time(t.duration)}</span>
                        </button>
                        <button
                            aria-label="Move up"
                            className={styles.mini}
                            disabled={i === 0}
                            onClick={() => box.act('move', { args: { from: i, to: i - 1 } })}
                            title="Move up"
                            type="button"
                        >
                            <Icon icon="arrowUp" />
                        </button>
                        <button
                            aria-label="Take out of the queue"
                            className={styles.mini}
                            onClick={() => box.act('remove', { args: { index: i } })}
                            title="Take out of the queue"
                            type="button"
                        >
                            <Icon icon="x" />
                        </button>
                    </div>
                ))}
            </div>
        </div>
    );
};
