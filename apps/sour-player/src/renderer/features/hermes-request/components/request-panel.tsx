import { openModal } from '@mantine/modals';
import { useQueryClient } from '@tanstack/react-query';
import { type ClipboardEvent, type DragEvent, useState } from 'react';

import styles from './request-panel.module.css';

import { toGroupSong } from '/@/renderer/features/group-play/api/group-play-api';
import {
    type GroupSong,
    useGroupPlayStore,
} from '/@/renderer/features/group-play/store/group-play.store';
import { MusicVideoTools } from '/@/renderer/features/hermes-request/components/request-button';
import {
    type RequestType,
    usePastedList,
} from '/@/renderer/features/hermes-request/components/smart-request-box';
import {
    bumpRequest,
    postJson,
    requestsKey,
    statusText,
    useHermesRequests,
    voteRequest,
} from '/@/renderer/features/hermes-request/components/use-requests';
import {
    isCommand,
    requestCommand,
    runHermesCommand,
} from '/@/renderer/features/hermes-request/utils/hermes-commands';
import {
    addToList,
    cutNotice,
    HOW_TO_PASTE,
    LIST_MAX,
    nextBatch,
    nothingNew,
    requestList,
    shortNote,
    spotifyTrackIds,
} from '/@/renderer/features/hermes-request/utils/spotify-list';
import { openVideoWall } from '/@/renderer/features/hermes-video/components/music-video-button';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { requestApi } from '/@/renderer/features/sour/api/sour-api';
import { FindSong } from '/@/renderer/features/sour/components/extras10';
import { RequestQuestion } from '/@/renderer/features/sour/components/request-question';
import { SongPicker } from '/@/renderer/features/sour/components/song-picker';
import { isIphone } from '/@/renderer/features/sour/mobile/ios-look';
import { useBoxAccess } from '/@/renderer/features/sour/sour-box/box-api';
import { BoxRequest } from '/@/renderer/features/sour/sour-box/box-library';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { loadVersions, versionsApi } from '/@/renderer/features/sour/versions/versions';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { type Song } from '/@/shared/types/domain-types';

// The request window from before 0.17, kept for the older looks (Bubble, Liquid, v2, Classic); Sail has the
// Request music page and its quick window (request-route.tsx, request-button.tsx). Ask Hermes Music for a
// song, album or artist without leaving Sour Player; it downloads it into the music folder and it shows up in
// the library after the next scan.
const RequestPanel = ({ versionOf }: { versionOf?: Song }) => {
    const url = useHermesUrl();
    const userName = useGroupPlayStore((state) => state.userName);
    const queryClient = useQueryClient();
    const me = useSourStore((state) => state.me);
    const [type, setType] = useState<RequestType>(versionOf ? 'version' : 'song');
    // (0.15) "Request a version": the song it goes under, and what to call it
    const [base, setBase] = useState<GroupSong | null>(() =>
        versionOf ? toGroupSong(versionOf) : null,
    );
    const [label, setLabel] = useState('');
    const [log, setLog] = useState<{ kind: string; text: string }[]>([]);
    const [query, setQuery] = useState('');
    const [busy, setBusy] = useState(false);
    // (0.16.2) Spotify songs pasted so far (a playlist longer than 100 songs comes in as its songs' links);
    // the same list as the Request music page's
    const pasted = usePastedList((s) => s.ids);
    const pasteNote = usePastedList((s) => s.note);
    const sending = usePastedList((s) => s.sending);
    // admins and the people they allow: requests can go to Sour Box instead of the library
    const boxAllowed = useBoxAccess();
    const [dest, setDest] = useState<'box' | 'library'>('library');
    const forBox = boxAllowed && dest === 'box';

    const requests = useHermesRequests();

    if (!url) {
        return (
            <Text isMuted>
                Requests go to Hermes Music. Add its address in Settings &gt; General &gt; Music
                videos first.
            </Text>
        );
    }

    const refresh = () => queryClient.invalidateQueries({ queryKey: requestsKey(url) });

    // (0.16.2) Spotify song links, pasted, dropped or typed: they go into the list instead of the box. A first
    // paste needs two songs or more; while a list is open one more song joins it too. True when taken.
    const takeSongs = (text: string) => {
        if (type === 'karaoke' || type === 'version') return false;
        const found = spotifyTrackIds(text);
        const list = usePastedList.getState().ids;
        if (found.length < (list.length ? 1 : 2)) return false;
        const next = addToList(list, found);
        usePastedList.setState({ ids: next.list, note: next.message });
        return true;
    };

    // an ordinary request: a song, an album, an artist or karaoke, by its name or its link
    const ask = (askQuery: string, askType: RequestType) =>
        postJson<{ imported?: number }>(`${url}/api/requests`, {
            by: userName.trim() || undefined,
            profile: me?.id,
            query: askQuery,
            type: askType,
        });

    // one request takes 2,000 songs: a longer list goes out in parts, and what is left stays in the list
    const sendList = async () => {
        const list = usePastedList.getState();
        if (!list.ids.length || list.sending || busy) return;
        const batch = nextBatch(list.ids);
        const n = batch.length.toLocaleString('en-US');
        setBusy(true);
        usePastedList.setState({ sending: true });
        try {
            if (batch.length === 1) {
                // one song by itself (it was pasted while the list before it went out) is an ordinary request:
                // a list needs two
                await ask(`https://open.spotify.com/track/${batch[0]}`, 'song');
                toast.success({ message: 'Requested 1 song' });
            } else {
                const r = await requestList(url, batch, userName.trim() || undefined, me?.id);
                toast.success({
                    message:
                        r.status === 'approval'
                            ? `Asked for ${n} songs: an admin has to say yes first`
                            : `Requested ${n} songs: they download one after another${batch.length >= 300 ? ', which takes a few hours for a list this long' : ''}`,
                });
            }
            // only what went out leaves the list (songs pasted while this was under way stay) - read from the
            // list as it is now, which also holds when the window was closed meanwhile
            const sent = new Set(batch);
            const left = usePastedList.getState().ids.filter((id) => !sent.has(id));
            usePastedList.setState({
                ids: left,
                note:
                    left.length > 1
                        ? 'The rest of the list: request these next.'
                        : left.length
                          ? 'One more song: request it next.'
                          : '',
            });
            refresh();
        } catch (error) {
            toast.error({ message: (error as Error).message });
        } finally {
            setBusy(false);
            usePastedList.setState({ sending: false });
        }
    };

    const send = async () => {
        if (query.trim().length < 2) return;
        if (takeSongs(query)) {
            setQuery('');
            return;
        }
        // Hermes Music's commands (/help lists them); /album, /artist and /karaoke are requests
        let sendQuery = query.trim();
        let sendType: RequestType = type;
        const typed = requestCommand(sendQuery);
        if (typed) {
            sendQuery = typed.query;
            sendType = typed.type;
        } else if (isCommand(sendQuery)) {
            setBusy(true);
            setLog([{ kind: 'echo', text: sendQuery }]);
            setQuery('');
            await runHermesCommand(url, sendQuery, (text, kind = 'info') =>
                setLog((lines) => [...lines, { kind, text }].slice(-80)),
            );
            setBusy(false);
            refresh();
            return;
        }
        if (sendQuery.length < 2) return;
        if (sendType === 'version') {
            if (!base) {
                toast.error({ message: 'Pick the song it is a version of first' });
                return;
            }
            setBusy(true);
            try {
                const song =
                    versionOf && versionOf.id === base.id
                        ? versionOf
                        : ({ artistName: base.artist, name: base.title } as Song);
                await versionsApi.request(
                    song,
                    sendQuery,
                    label.trim() || undefined,
                    userName.trim() || undefined,
                );
                toast.success({
                    message: `Asked for a version of ${base.title}: it shows up in its versions when it's ready`,
                });
                setQuery('');
                setLabel('');
                refresh();
                for (const ms of [20000, 60000, 150000])
                    window.setTimeout(() => void loadVersions().catch(() => undefined), ms);
            } catch (error) {
                toast.error({ message: (error as Error).message });
            } finally {
                setBusy(false);
            }
            return;
        }
        setBusy(true);
        try {
            const json = await ask(sendQuery, sendType);
            toast.success({
                message: json.imported
                    ? `Requested ${json.imported} playlists from that profile`
                    : `Requested ${sendQuery}`,
            });
            setQuery('');
            refresh();
        } catch (error) {
            toast.error({ message: (error as Error).message });
        } finally {
            setBusy(false);
        }
    };

    // songs dragged over from Spotify arrive as the same links
    const onDrop = (e: DragEvent) => {
        if (takeSongs(e.dataTransfer.getData('text/plain'))) e.preventDefault();
    };
    // (anywhere in the window: without this only the text boxes take a drop, and those take it by themselves)
    const onDragOver = (e: DragEvent) => {
        if ((e.target as HTMLElement).closest?.('input, textarea')) return;
        if (e.dataTransfer.types.includes('text/plain')) e.preventDefault();
    };

    // paste a screenshot of a playlist: Hermes Music reads the songs and queues them all
    const onPaste = (e: ClipboardEvent) => {
        const file = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'));
        if (!file) {
            if (takeSongs(e.clipboardData.getData('text/plain'))) e.preventDefault();
            return;
        }
        e.preventDefault();
        const reader = new FileReader();
        reader.onload = () => {
            setBusy(true);
            toast.info({ message: 'Reading the songs in that screenshot...' });
            requestApi
                .screenshot(url, String(reader.result), me, userName.trim() || 'Sour Player')
                .then((r) => {
                    toast.success({ message: `Queued ${r.queued} songs from the screenshot` });
                    refresh();
                })
                .catch((error: Error) => toast.error({ message: error.message }))
                .finally(() => setBusy(false));
        };
        reader.readAsDataURL(file);
    };

    const placeholder =
        type === 'song'
            ? 'Song and artist, e.g. mr brightside the killers'
            : type === 'album'
              ? 'Album name, e.g. hot fuss'
              : type === 'karaoke'
                ? 'The song to sing along to, e.g. toby fox hotel (gets its instrumental)'
                : type === 'version'
                  ? 'A link to the version (YouTube, Spotify, SoundCloud...) or a few words, e.g. kasane teto'
                  : 'Artist name, e.g. the killers';

    return (
        <Stack
            gap="md"
            onDragOver={forBox ? undefined : onDragOver}
            onDrop={forBox ? undefined : onDrop}
            onPaste={forBox ? undefined : onPaste}
        >
            {boxAllowed && (
                <SegmentedControl
                    data={[
                        { label: 'Library', value: 'library' },
                        { label: 'Sour Box', value: 'box' },
                    ]}
                    onChange={(value) => setDest(value as 'box' | 'library')}
                    value={dest}
                />
            )}
            {forBox ? (
                <BoxRequest />
            ) : (
                <>
                    <SegmentedControl
                        data={[
                            { label: 'Song', value: 'song' },
                            { label: 'Album', value: 'album' },
                            { label: 'Artist', value: 'artist' },
                            { label: 'Karaoke', value: 'karaoke' },
                            { label: 'Version', value: 'version' },
                        ]}
                        onChange={(value) => setType(value as RequestType)}
                        value={type}
                    />
                    {type === 'version' && (
                        <Stack gap={6}>
                            <Text isMuted size="xs">
                                Another version of a song you have (a cover, a sped-up edit...): it
                                goes under the song instead of next to it, and plays from the
                                song&#39;s versions.
                            </Text>
                            <SongPicker onPick={setBase} picked={base} />
                            <TextInput
                                onChange={(e) => setLabel(e.currentTarget.value)}
                                placeholder="Its name (optional), e.g. Kasane Teto"
                                size="xs"
                                value={label}
                            />
                        </Stack>
                    )}
                    <Group gap="xs" wrap="nowrap">
                        <TextInput
                            autoFocus
                            flex={1}
                            onChange={(e) => setQuery(e.currentTarget.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') send();
                            }}
                            placeholder={placeholder}
                            value={query}
                        />
                        <Button
                            disabled={busy || query.trim().length < 2}
                            onClick={send}
                            variant="filled"
                        >
                            Request
                        </Button>
                    </Group>
                    {pasted.length > 0 && type !== 'karaoke' && type !== 'version' && (
                        <div className={styles.pasted}>
                            <div className={styles.text}>
                                <Text fw={700} size="sm">
                                    {`${pasted.length.toLocaleString('en-US')} ${pasted.length === 1 ? 'song' : 'songs'} from Spotify`}
                                </Text>
                                <Text isMuted size="xs">
                                    {pasteNote}
                                </Text>
                            </div>
                            <div className={styles.pastedActions}>
                                <Button
                                    disabled={busy || sending}
                                    onClick={() => usePastedList.setState({ ids: [], note: '' })}
                                    size="xs"
                                    variant="subtle"
                                >
                                    Clear
                                </Button>
                                <Button
                                    disabled={busy || sending}
                                    loading={busy || sending}
                                    onClick={sendList}
                                    size="xs"
                                    variant="filled"
                                >
                                    {pasted.length > LIST_MAX
                                        ? `Request the first ${nextBatch(pasted).length.toLocaleString('en-US')}`
                                        : pasted.length === 1
                                          ? 'Request 1 song'
                                          : `Request all ${pasted.length.toLocaleString('en-US')}`}
                                </Button>
                            </div>
                        </div>
                    )}
                    <Text isMuted size="xs">
                        You can also paste a Spotify, YouTube or YouTube Music link (song, album or
                        playlist), a Spotify profile or YouTube channel link (all its public
                        playlists), or a screenshot of a playlist{isIphone() ? '' : ' (Ctrl+V)'}.
                        Hermes Music&#39;s commands work here too: type /help. Downloaded songs show
                        up after Navidrome&#39;s next scan.
                    </Text>
                    <Text isMuted size="xs">
                        {`A Spotify playlist with more than 100 songs: Spotify shows apps only its first 100, so ${HOW_TO_PASTE}.`}
                    </Text>
                    {log.length > 0 && (
                        <div className={styles.log}>
                            {log.map((line, i) => (
                                <div
                                    className={
                                        styles[
                                            `log${line.kind[0].toUpperCase()}${line.kind.slice(1)}`
                                        ] || styles.logLine
                                    }
                                    key={i}
                                >
                                    {line.kind === 'echo' ? `> ${line.text}` : line.text}
                                </div>
                            ))}
                        </div>
                    )}
                    <Button onClick={openVideoWall} size="xs" variant="default" w="fit-content">
                        Video wall
                    </Button>
                    <MusicVideoTools older />
                    <Stack gap={4}>
                        <Text fw={700} size="sm">
                            Recent requests
                        </Text>
                        <div className={styles.list}>
                            {(requests.data ?? []).slice(0, 20).map((r) => (
                                <div className={styles.row} key={r.id}>
                                    <span className={styles.type}>{r.type}</span>
                                    <div className={styles.text}>
                                        <Text fw={600} size="sm" truncate>
                                            {r.title || r.query}
                                        </Text>
                                        <Text isMuted size="xs" truncate>
                                            {[r.artist, r.by && `asked by ${r.by}`, shortNote(r)]
                                                .filter(Boolean)
                                                .join(' - ')}
                                        </Text>
                                    </div>
                                    <span
                                        className={
                                            (!nothingNew(r) && styles[r.status]) || styles.status
                                        }
                                    >
                                        {statusText(r)}
                                    </span>
                                    {cutNotice(r) && (
                                        <div className={styles.notice}>{cutNotice(r)}</div>
                                    )}
                                    {r.status === 'pending' && me && (
                                        <button
                                            className={
                                                r.voters?.includes(me.id)
                                                    ? styles.voted
                                                    : styles.vote
                                            }
                                            onClick={() => voteRequest(url, me, r, queryClient)}
                                            title="Upvote: most-wanted downloads first"
                                            type="button"
                                        >
                                            &#9650; {r.votes ?? 0}
                                        </button>
                                    )}
                                    {r.status === 'ask' && r.ask && (
                                        <div className={styles.ask}>
                                            <RequestQuestion ask={r.ask} id={r.id} />
                                        </div>
                                    )}
                                    {r.status === 'pending' && !!r.pos && r.pos > 1 && (
                                        <ActionIcon
                                            icon="arrowUpToLine"
                                            onClick={() => bumpRequest(url, r, queryClient)}
                                            size="sm"
                                            tooltip={{ label: 'Move to the front' }}
                                            variant="subtle"
                                        />
                                    )}
                                </div>
                            ))}
                            {requests.isError && (
                                <Text isMuted p="sm" size="sm">
                                    Couldn&#39;t reach Hermes Music.
                                </Text>
                            )}
                        </div>
                    </Stack>
                    <FindSong />
                </>
            )}
        </Stack>
    );
};

// (0.15) versionOf opens it on "Version" with the song attached
export const openRequestPanel = (versionOf?: Song) =>
    openModal({
        children: <RequestPanel versionOf={versionOf} />,
        size: 'lg',
        title: versionOf ? `Request a version of ${versionOf.name}` : 'Request music',
    });
