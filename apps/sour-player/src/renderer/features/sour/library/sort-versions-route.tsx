import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { useState } from 'react';

import styles from './library-page.module.css';

import { api } from '/@/renderer/api';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useSearchTermFilter } from '/@/renderer/features/shared/hooks/use-search-term-filter';
import { plural, SailSearch, SailToolbar } from '/@/renderer/features/shared/sail/sail-list';
import shared from '/@/renderer/features/shared/sail/sail-list.module.css';
import {
    byText,
    isInstrumentalSong,
    withoutMarker,
} from '/@/renderer/features/sour/library/library-data';
import {
    ChoiceChips,
    Empty,
    LibraryPage,
    RoundTool,
    SongCover,
    useShownCount,
    useUrlChoice,
} from '/@/renderer/features/sour/library/library-page';
import { useMyProfile } from '/@/renderer/features/sour/store/sour.store';
import { afterPutUnder, openPutUnder } from '/@/renderer/features/sour/versions/version-picker';
import { versionsApi } from '/@/renderer/features/sour/versions/versions';
import { queryClient } from '/@/renderer/lib/react-query';
import { useCurrentServer } from '/@/renderer/store';
import { toast } from '/@/shared/components/toast/toast';
import { type Song, SongListSort, SortOrder } from '/@/shared/types/domain-types';

/*
 * (0.17.4) Admins: Library > Sort versions. Finds songs in the library that are really versions of another
 * song (instrumentals, and songs with the same name) and puts them under the main song in one click, the same
 * as a song's "Put under another song..." menu item. Nothing moves until an admin clicks.
 */

const PAGE = 500;
const MAX_PAGES = 100;

// the name two songs share: no "(Instrumental)", "(Live)", "[Remix]" or " - Edit", no case or punctuation
const baseName = (name: string) =>
    withoutMarker(name || '')
        .normalize('NFKC')
        .replace(/\s*[([【][^)\]】]*[)\]】]/g, ' ')
        .replace(/\s+-\s+.*$/, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

interface Group {
    key: string;
    songs: Song[];
}

const useAllSongs = (serverId: string, enabled: boolean) => {
    const [count, setCount] = useState(0);
    const query = useQuery({
        enabled: enabled && !!serverId,
        // (kept for half an hour: a big library takes a while to look through)
        gcTime: 30 * 60000,
        queryFn: async ({ signal }) => {
            const all: Song[] = [];
            for (let page = 0; page < MAX_PAGES; page++) {
                const res = await api.controller.getSongList({
                    apiClientProps: { serverId, signal },
                    query: {
                        limit: PAGE,
                        sortBy: SongListSort.NAME,
                        sortOrder: SortOrder.ASC,
                        startIndex: page * PAGE,
                    },
                });
                const items = res?.items ?? [];
                all.push(...items);
                setCount(all.length);
                if (items.length < PAGE) break;
            }
            return all;
        },
        queryKey: ['sour-sort-versions', serverId],
        staleTime: 10 * 60000,
    });
    return { ...query, count };
};

// the song the others go under: not an instrumental, the plainest name, then the most played
const mainOf = (songs: Song[]) =>
    [...songs].sort(
        (a, b) =>
            Number(isInstrumentalSong(a)) - Number(isInstrumentalSong(b)) ||
            a.name.length - b.name.length ||
            (b.playCount ?? 0) - (a.playCount ?? 0),
    )[0];

const SortVersionsRoute = () => {
    const server = useCurrentServer();
    const serverId = server?.id || '';
    const hermes = useHermesUrl();
    const profile = useMyProfile();
    const admin = !!profile.data?.admin;
    const { searchTerm } = useSearchTermFilter();
    const [show, setShow] = useUrlChoice('show');
    // the main song an admin picked for a group (else mainOf)
    const [mains, setMains] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState<string>('');

    const songs = useAllSongs(serverId, admin && !!hermes);
    const all = songs.data ?? [];
    // a song that became a version leaves the list (and the kept list) at once
    const gone = (song: Song) =>
        queryClient.setQueryData<Song[]>(['sour-sort-versions', serverId], (list) =>
            list?.filter((s) => s.id !== song.id),
        );

    const byKey = new Map<string, Song[]>();
    for (const song of all) {
        const key = baseName(song.name);
        if (!key) continue;
        const list = byKey.get(key);
        if (list) list.push(song);
        else byKey.set(key, [song]);
    }
    const words = (searchTerm || '').toLowerCase().split(/\s+/).filter(Boolean);
    const groups: Group[] = [];
    const lonely: Song[] = [];
    for (const [key, list] of byKey) {
        if (
            words.length &&
            !words.every((w) =>
                list.some((s) => `${s.name} ${s.artistName}`.toLowerCase().includes(w)),
            )
        )
            continue;
        const inst = list.some(isInstrumentalSong);
        if (list.length < 2) {
            if (inst && show !== 'same') lonely.push(list[0]);
            continue;
        }
        if (show === 'inst' && !inst) continue;
        // same name: two or more songs that aren't instrumentals
        if (show === 'same' && list.filter((s) => !isInstrumentalSong(s)).length < 2) continue;
        groups.push({ key, songs: list });
    }
    groups.sort((a, b) => byText(a.songs[0].name, b.songs[0].name));
    lonely.sort((a, b) => byText(a.name, b.name));

    const { sentinel, shown } = useShownCount(
        groups.length + lonely.length,
        `${show}|${words.join(' ')}`,
        30,
    );
    const lonelyShown = lonely.slice(0, Math.max(0, shown - groups.length));

    const putUnder = async (song: Song, main: Song) => {
        setBusy(song.id);
        try {
            const r = await versionsApi.link(song, {
                artist: main.artistName || main.albumArtistName || '',
                file: main.path || undefined,
                title: main.name,
            });
            gone(song);
            toast.success({
                message: `${song.name} is now the "${r.label}" version of ${r.under.title} (it leaves the library after the next scan)`,
            });
            afterPutUnder(song);
        } catch (e) {
            toast.error({ message: (e as Error).message });
        } finally {
            setBusy('');
        }
    };

    const row = (song: Song, main: null | Song, groupKey: string) => (
        <li className={styles.row} key={song.id}>
            <span className={styles.rowArt}>
                <SongCover serverId={serverId} song={song} />
            </span>
            <span className={styles.text}>
                <span className={styles.rowTitle} title={song.name}>
                    {song.name}
                </span>
                <span className={styles.sub}>
                    {[main && song.id === main.id ? 'Main song' : '', song.artistName, song.album]
                        .filter(Boolean)
                        .join(' · ')}
                </span>
            </span>
            <span className={styles.where}>{isInstrumentalSong(song) ? 'Instrumental' : ''}</span>
            <span className={styles.sortTools}>
                {main && song.id === main.id ? null : main ? (
                    <>
                        <button
                            className={shared.tool}
                            onClick={() => setMains((m) => ({ ...m, [groupKey]: song.id }))}
                            type="button"
                        >
                            Make main
                        </button>
                        <button
                            className={clsx(shared.tool, shared.toolOn)}
                            disabled={!!busy}
                            onClick={() => void putUnder(song, main)}
                            type="button"
                        >
                            {busy === song.id ? 'Moving…' : 'Move under main'}
                        </button>
                    </>
                ) : (
                    <button
                        className={shared.tool}
                        onClick={() => openPutUnder(song, () => gone(song))}
                        type="button"
                    >
                        Pick a song…
                    </button>
                )}
            </span>
        </li>
    );

    const note = songs.isFetching
        ? `Looking through ${plural(songs.count, 'song')}…`
        : songs.data
          ? `${plural(groups.length, 'group')} · ${plural(lonely.length, 'lone instrumental')}`
          : undefined;

    return (
        <LibraryPage
            note={note}
            title="Sort versions"
            toolbar={
                <SailToolbar
                    end={
                        <RoundTool
                            busy={songs.isFetching}
                            icon="refresh"
                            label="Look again"
                            onClick={() => void songs.refetch()}
                        />
                    }
                >
                    <SailSearch placeholder="Search songs" />
                    <ChoiceChips
                        label="Show"
                        onPick={setShow}
                        options={[
                            { label: 'All', value: '' },
                            { label: 'Instrumentals', value: 'inst' },
                            { label: 'Same name', value: 'same' },
                        ]}
                        value={show}
                    />
                </SailToolbar>
            }
        >
            {!hermes ? (
                <Empty title="Versions need Hermes Music">
                    Versions are kept by Hermes Music, and this app isn&apos;t connected to one.
                </Empty>
            ) : profile.isLoading ? (
                <Empty title="Loading…" />
            ) : !admin ? (
                <Empty title="For admins">Only admins can sort songs into versions.</Empty>
            ) : !songs.data ? (
                <Empty title="Looking through the library…" />
            ) : !groups.length && !lonely.length ? (
                <Empty title="Nothing to sort">
                    No instrumentals or songs with the same name were found.
                </Empty>
            ) : (
                <div className={styles.listWrap}>
                    {groups.slice(0, shown).map((group) => {
                        const main =
                            group.songs.find((s) => s.id === mains[group.key]) ??
                            mainOf(group.songs);
                        return (
                            <ul
                                className={styles.rows}
                                key={group.key}
                                style={{ marginBottom: 18 }}
                            >
                                {[main, ...group.songs.filter((s) => s.id !== main.id)].map((s) =>
                                    row(s, main, group.key),
                                )}
                            </ul>
                        );
                    })}
                    {lonelyShown.length > 0 && (
                        <>
                            <Empty title="Instrumentals with no main song found">
                                Their song may have another name here. Pick it by hand.
                            </Empty>
                            <ul className={styles.rows}>
                                {lonelyShown.map((s) => row(s, null, ''))}
                            </ul>
                        </>
                    )}
                    {sentinel}
                </div>
            )}
        </LibraryPage>
    );
};

const SortVersionsRouteWithBoundary = () => (
    <PageErrorBoundary>
        <SortVersionsRoute />
    </PageErrorBoundary>
);

export default SortVersionsRouteWithBoundary;
