import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
    type KeyboardEvent,
    memo,
    type MouseEvent,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';

import styles from './library-page.module.css';

import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useSearchTermFilter } from '/@/renderer/features/shared/hooks/use-search-term-filter';
import { plural, SailSearch, SailToolbar } from '/@/renderer/features/shared/sail/sail-list';
import {
    addedAt,
    byText,
    clock,
    kindsIn,
    lookAgainForSongs,
    playRows,
    useVersionedSongs,
    useVersionSongs,
} from '/@/renderer/features/sour/library/library-data';
import {
    ChoiceChips,
    Empty,
    LibraryPage,
    RoundTool,
    SongCover,
    SortPill,
    useShownCount,
    useUrlChoice,
} from '/@/renderer/features/sour/library/library-page';
import {
    heartVersion,
    isOldHermes,
    KIND_NAMES,
    loadVersions,
    ORIGINAL,
    type SongVersion,
    useLoaded,
    useVersions,
    VERSION_KINDS,
    type VersionedSong,
    type VersionKind,
} from '/@/renderer/features/sour/versions/versions';
import { useCurrentServer, usePlayerSong } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { toast } from '/@/shared/components/toast/toast';
import { LibraryItem, type Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

/*
 * (0.17) Library > Versions: every song that has other versions (a cover, a live take, an instrumental...),
 * each as one block: the song on top, its versions as rows under it. Hermes Music keeps versions under their
 * song, so nothing else in the library lists them; here they are easy to find. A click on a version plays
 * the song in that version; the song's own play button plays the original.
 */

const SORTS = [
    { label: 'Newest version', value: '' },
    { label: 'Song title', value: 'title' },
    { label: 'Artist', value: 'artist' },
    { label: 'Most versions', value: 'most' },
];

const newest = (entry: VersionedSong) => Math.max(0, ...entry.versions.map(addedAt));

const sorted = (entries: VersionedSong[], sort: string) => {
    const list = [...entries];
    if (sort === 'title') return list.sort((a, b) => byText(a.title, b.title));
    if (sort === 'artist')
        return list.sort((a, b) => byText(a.artist, b.artist) || byText(a.title, b.title));
    if (sort === 'most')
        return list.sort(
            (a, b) => b.versions.length - a.versions.length || byText(a.title, b.title),
        );
    return list.sort((a, b) => newest(b) - newest(a) || byText(a.title, b.title));
};

const hasWords = (words: string[], ...fields: (null | string | undefined)[]) => {
    const text = fields.filter(Boolean).join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
};

interface Block {
    entry: VersionedSong;
    // the versions to show (all of them, or the ones the search or the kind chip kept)
    versions: SongVersion[];
}

const heartFailed = (e: Error) =>
    isOldHermes(e) ? toast.warn({ message: e.message }) : toast.error({ message: e.message });

const VersionRow = ({
    entry,
    onPlay,
    song,
    v,
}: {
    entry: VersionedSong;
    onPlay: (version: string) => void;
    song?: Song;
    v: SongVersion;
}) => {
    const hearted = useVersions((s) => (s.favs[entry.key] || []).some((f) => f.id === v.id));
    const playing = usePlayerSong();
    const loaded = useLoaded((s) => (playing?._uniqueId ? s.v[playing._uniqueId] : undefined));
    const on = !!song && playing?.id === song.id && loaded === v.id;
    const kind = v.kind ? KIND_NAMES[v.kind] : '';
    const length = clock(v.seconds);
    return (
        <li className={clsx(styles.version, on && styles.playing)}>
            <button
                className={styles.versionMain}
                disabled={!song}
                onClick={() => onPlay(v.id)}
                title={song ? `Play ${entry.title} in this version` : undefined}
                type="button"
            >
                <span className={styles.versionIcon}>
                    <Icon icon={on ? 'audioLines' : 'mediaPlay'} size="sm" />
                </span>
                <span className={styles.text}>
                    <span className={styles.versionName}>
                        <span className={styles.ellipsis}>{v.label}</span>
                        {kind && <span className={styles.kind}>{kind}</span>}
                    </span>
                    {v.by && <span className={styles.sub}>{`from ${v.by}`}</span>}
                </span>
                {length && <span className={styles.length}>{length}</span>}
            </button>
            <button
                aria-label={hearted ? `Unheart ${v.label}` : `Heart ${v.label}`}
                aria-pressed={hearted}
                className={clsx(styles.heart, hearted && styles.hearted)}
                onClick={() =>
                    void heartVersion(entry, v.id, !hearted, song?.id).catch(heartFailed)
                }
                title={hearted ? `Unheart ${v.label}` : `Heart ${v.label}`}
                type="button"
            >
                <Icon fill={hearted ? 'primary' : undefined} icon="favorite" size="md" />
            </button>
        </li>
    );
};

// (memo: a lookup that finishes re-renders only its own block)
const SongBlock = memo(function SongBlock({
    block,
    failed,
    missing,
    onPlay,
    serverId,
    song,
}: {
    block: Block;
    failed: boolean;
    missing: boolean;
    onPlay: (song: Song, version: string) => void;
    serverId: string;
    song?: Song;
}) {
    const { entry, versions } = block;
    const playing = usePlayerSong();
    const loaded = useLoaded((s) => (playing?._uniqueId ? s.v[playing._uniqueId] : undefined));
    const original = !!song && playing?.id === song.id && (loaded ?? ORIGINAL) === ORIGINAL;
    const menu = (e: MouseEvent<HTMLElement>) => {
        if (!song) return;
        e.preventDefault();
        ContextMenuController.call({ cmd: { items: [song], type: LibraryItem.SONG }, event: e });
    };
    const key = (e: KeyboardEvent<HTMLElement>) => {
        if (e.key !== 'Enter' || e.target !== e.currentTarget || !song) return;
        e.preventDefault();
        onPlay(song, ORIGINAL);
    };
    const hidden = entry.versions.length - versions.length;
    return (
        <section className={styles.block}>
            <div
                className={clsx(styles.blockSong, original && styles.playing)}
                onContextMenu={menu}
                onDoubleClick={() => song && onPlay(song, ORIGINAL)}
                onKeyDown={key}
                tabIndex={song ? 0 : -1}
            >
                <SongCover className={styles.blockCover} serverId={serverId} song={song} />
                <div className={styles.text}>
                    <span className={styles.blockTitle} title={song?.name || entry.title}>
                        {song?.name || entry.title}
                    </span>
                    <span className={styles.sub} title={song?.artistName || entry.artist}>
                        {song?.artistName || entry.artist}
                    </span>
                    {missing && <span className={styles.missing}>Not in the library</span>}
                    {failed && (
                        <span className={styles.missing}>
                            Couldn&apos;t look this song up. Try Refresh
                        </span>
                    )}
                </div>
                {song && (
                    <button
                        aria-label={`Play the original ${song.name}`}
                        className={styles.blockPlay}
                        onClick={() => onPlay(song, ORIGINAL)}
                        title="Play the original"
                        type="button"
                    >
                        <Icon icon={original ? 'audioLines' : 'mediaPlay'} size="md" />
                    </button>
                )}
            </div>
            <ul className={styles.versions}>
                {versions.map((v) => (
                    <VersionRow
                        entry={entry}
                        key={v.id}
                        onPlay={(version) => song && onPlay(song, version)}
                        song={song}
                        v={v}
                    />
                ))}
            </ul>
            {hidden > 0 && (
                <span className={styles.blockMore}>
                    {`and ${plural(hidden, 'more version')} not shown by the search or the chips`}
                </span>
            )}
        </section>
    );
});

const VersionsRoute = () => {
    const serverId = useCurrentServer()?.id || '';
    const hermes = useHermesUrl();
    const player = usePlayer();
    const queryClient = useQueryClient();
    const entries = useVersionedSongs();
    const { searchTerm } = useSearchTermFilter();
    const [sort, setSort] = useUrlChoice('sort');
    const [kindChoice, setKind] = useUrlChoice('kind');

    // the list comes with the app's start (and is kept from last time); the page asks again when it opens
    const [loading, setLoading] = useState(true);
    const refresh = () => {
        setLoading(true);
        // (and the songs that got no answer from the music server, or weren't found)
        void lookAgainForSongs(queryClient, serverId);
        void loadVersions()
            .catch(() => null)
            .finally(() => setLoading(false));
    };
    useEffect(() => {
        let gone = false;
        void loadVersions()
            .catch(() => null)
            .finally(() => {
                if (!gone) setLoading(false);
            });
        return () => {
            gone = true;
        };
    }, [serverId, hermes]);

    const kinds = kindsIn(
        entries.flatMap((entry) => entry.versions),
        VERSION_KINDS,
    );
    const kind = kinds.includes(kindChoice as VersionKind) ? (kindChoice as VersionKind) : '';
    const words = (searchTerm || '').toLowerCase().split(/\s+/).filter(Boolean);

    const blocks: Block[] = [];
    for (const entry of sorted(entries, sort)) {
        let versions = kind ? entry.versions.filter((v) => v.kind === kind) : entry.versions;
        // the song's own name matches: all its versions; otherwise only the versions whose name does
        if (words.length && !hasWords(words, entry.title, entry.artist))
            versions = versions.filter((v) => hasWords(words, v.label, v.by));
        if (versions.length) blocks.push({ entry, versions });
    }

    const { sentinel, shown } = useShownCount(
        blocks.length,
        `${sort}|${kind}|${words.join(' ')}`,
        24,
    );
    const visible = blocks.slice(0, shown);
    const found = useVersionSongs(visible.map((block) => block.entry));

    const play = (song: Song, version: string) => {
        // the song clicked in the version clicked, then the other songs on the page (in the version the app
        // plays them in anyway)
        const rows = visible
            .map((block) => found[block.entry.key]?.song)
            .filter((s): s is Song => !!s)
            .map((s) => (s.id === song.id ? { song: s, version } : { song: s }));
        playRows(player.addToQueueByData, rows, Play.NOW, { song, version });
    };
    // the blocks get one click handler that stays the same and plays from the newest list
    const playRef = useRef(play);
    useLayoutEffect(() => {
        playRef.current = play;
    });
    const onPlay = useCallback((song: Song, version: string) => playRef.current(song, version), []);

    const total = entries.reduce((sum, entry) => sum + entry.versions.length, 0);
    const note = entries.length
        ? `${plural(entries.length, 'song')} · ${plural(total, 'version')}`
        : loading && hermes
          ? 'Loading…'
          : undefined;

    return (
        <LibraryPage
            note={note}
            title="Versions"
            toolbar={
                <SailToolbar
                    end={
                        hermes ? (
                            <RoundTool
                                busy={loading}
                                icon="refresh"
                                label="Refresh"
                                onClick={refresh}
                            />
                        ) : undefined
                    }
                >
                    <SortPill onPick={setSort} options={SORTS} value={sort} />
                    <SailSearch placeholder="Search songs and versions" />
                    {kinds.length > 0 && (
                        <ChoiceChips
                            label="Kind of version"
                            onPick={setKind}
                            options={[
                                { label: 'All', value: '' },
                                ...kinds.map((k) => ({ label: KIND_NAMES[k], value: k })),
                            ]}
                            value={kind}
                        />
                    )}
                </SailToolbar>
            }
        >
            {!hermes ? (
                <Empty title="Versions need Hermes Music">
                    Other versions of a song (a cover, a live take, an instrumental) are kept by
                    Hermes Music, and this app isn&apos;t connected to one.
                </Empty>
            ) : !entries.length && loading ? (
                <Empty title="Loading versions…" />
            ) : !entries.length ? (
                <Empty title="No versions yet">
                    A version is another take on a song you already have: a cover, a live recording,
                    a sped-up edit, an instrumental. To add one, open a song&apos;s menu and pick
                    Request a version. Songs that have versions show up here.
                </Empty>
            ) : !blocks.length ? (
                <Empty title="Nothing matches">Try other words, or another kind.</Empty>
            ) : (
                <div className={styles.listWrap}>
                    <div className={styles.blocks}>
                        {visible.map((block) => (
                            <SongBlock
                                block={block}
                                failed={!!found[block.entry.key]?.failed}
                                key={block.entry.key}
                                missing={!!found[block.entry.key]?.missing}
                                onPlay={onPlay}
                                serverId={serverId}
                                song={found[block.entry.key]?.song}
                            />
                        ))}
                    </div>
                    {sentinel}
                </div>
            )}
        </LibraryPage>
    );
};

const VersionsRouteWithBoundary = () => (
    <PageErrorBoundary>
        <VersionsRoute />
    </PageErrorBoundary>
);

export default VersionsRouteWithBoundary;
