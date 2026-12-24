import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { type ClipboardEvent, type ComponentProps, type DragEvent, useState } from 'react';
import { create } from 'zustand';

import styles from './request.module.css';

import { toGroupSong } from '/@/renderer/features/group-play/api/group-play-api';
import {
    type GroupSong,
    useGroupPlayStore,
} from '/@/renderer/features/group-play/store/group-play.store';
import { requestsKey } from '/@/renderer/features/hermes-request/components/use-requests';
import {
    isCommand,
    requestCommand,
    runHermesCommand,
} from '/@/renderer/features/hermes-request/utils/hermes-commands';
import {
    addToList,
    HOW_TO_PASTE,
    LIST_MAX,
    nextBatch,
    requestList,
    spotifyTrackIds,
} from '/@/renderer/features/hermes-request/utils/spotify-list';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { requestApi } from '/@/renderer/features/sour/api/sour-api';
import { SongPicker } from '/@/renderer/features/sour/components/song-picker';
import { isIphone } from '/@/renderer/features/sour/mobile/ios-look';
import { useBoxAccess } from '/@/renderer/features/sour/sour-box/box-api';
import { BoxRequest } from '/@/renderer/features/sour/sour-box/box-library';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { loadVersions, versionsApi } from '/@/renderer/features/sour/versions/versions';
import { Icon } from '/@/shared/components/icon/icon';
import { Popover } from '/@/shared/components/popover/popover';
import { toast } from '/@/shared/components/toast/toast';
import { type Song } from '/@/shared/types/domain-types';

// Request music's one box (0.17): paste a link or type a song. A link says what it is by itself (shown as a
// chip in the box); typed words are a song unless another kind is picked. Spotify song links pasted, dropped
// or typed go into a list; a screenshot of a playlist is read by Hermes Music; Hermes Music's commands (/help)
// work too. Requests can go to Sour Box instead of the library (for the people allowed to use it).

type IconName = ComponentProps<typeof Icon>['icon'];

// (0.16.2) the pasted list is kept outside the box: another dialog taking its place ("Video wall", "Is this
// the song?") used to throw away what could be several rounds of copy and paste. Kept here and not in the
// box, what was sent also leaves the list when Hermes Music answers after the box is gone.
export const usePastedList = create<{ ids: string[]; note: string; sending: boolean }>(() => ({
    ids: [],
    note: '',
    sending: false,
}));

// (0.17) what the Request music page opens with, when something sent the phone there (a song's "Request a
// version"): a new `at` starts the box afresh
export const useRequestIntent = create<{ at: number; versionOf?: Song }>(() => ({ at: 0 }));

export type RequestType = 'album' | 'artist' | 'karaoke' | 'song' | 'version';

const KINDS: { icon: IconName; label: string; value: RequestType }[] = [
    { icon: 'itemSong', label: 'Song', value: 'song' },
    { icon: 'album', label: 'Album', value: 'album' },
    { icon: 'artist', label: 'Artist', value: 'artist' },
    { icon: 'microphone', label: 'Karaoke', value: 'karaoke' },
    { icon: 'related', label: 'Version of...', value: 'version' },
];

const PLACEHOLDER: Record<RequestType, string> = {
    album: 'Paste a link or type an album',
    artist: 'Paste a link or type an artist',
    karaoke: 'A song to sing along to (it gets its instrumental)',
    song: 'Paste a link or type a song',
    version: 'A link to the version (YouTube, Spotify, SoundCloud...) or a few words',
};

const SPOTIFY_KIND: Record<string, string> = {
    album: 'album',
    artist: 'artist',
    playlist: 'playlist',
    track: 'song',
    user: 'profile',
};

// what was typed or pasted, the way Hermes Music will take it; null: words (the picked kind says what they are)
export const sniff = (text: string): null | { label: string; link: boolean } => {
    const t = text.trim();
    if (!t) return null;
    const spotify =
        /open\.spotify\.com\/(?:intl-[\w-]+\/)?(track|album|artist|playlist|user)\//i.exec(t);
    if (spotify) return { label: `Spotify ${SPOTIFY_KIND[spotify[1].toLowerCase()]}`, link: true };
    if (/^https?:\/\/((www|m|music)\.)?youtube\.com\/|^https?:\/\/youtu\.be\//i.test(t)) {
        const music = /music\.youtube\.com/i.test(t);
        const what = /[?&]list=|\/playlist/i.test(t)
            ? 'playlist'
            : /\/(@|channel\/|c\/|user\/)/i.test(t)
              ? 'channel'
              : music
                ? 'song'
                : 'video';
        return { label: `${music ? 'YouTube Music' : 'YouTube'} ${what}`, link: true };
    }
    if (/^https?:\/\/(www\.|m\.)?soundcloud\.com\//i.test(t)) {
        return { label: 'SoundCloud link', link: true };
    }
    if (/^https?:\/\//i.test(t)) return { label: 'Link', link: true };
    const typed = requestCommand(t);
    if (typed) {
        return {
            label:
                typed.type === 'album' ? 'Album' : typed.type === 'artist' ? 'Artist' : 'Karaoke',
            link: false,
        };
    }
    if (isCommand(t)) return { label: 'Command', link: false };
    return null;
};

// the "?" next to Request music: what else the box takes
export const RequestHelp = () => (
    <Popover position="bottom-end" width={360} withArrow>
        <Popover.Target>
            <button aria-label="What the box takes" className={styles.help} type="button">
                ?
            </button>
        </Popover.Target>
        <Popover.Dropdown>
            <div className={styles.helpText}>
                <p>
                    Type a song (with its artist for the best result), or pick Album, Artist or
                    Karaoke first. Or paste a Spotify, YouTube or YouTube Music link (a song, an
                    album or a playlist), a Spotify profile or YouTube channel link (all its public
                    playlists), or a screenshot of a playlist{isIphone() ? '' : ' (Ctrl+V)'}.
                </p>
                <p>{`A Spotify playlist with more than 100 songs: Spotify shows apps only its first 100, so ${HOW_TO_PASTE}.`}</p>
                <p>
                    Hermes Music&apos;s commands work here too: type /help. Downloaded songs show up
                    after Navidrome&apos;s next scan.
                </p>
            </div>
        </Popover.Dropdown>
    </Popover>
);

export const SmartRequestBox = ({
    autoFocus,
    compact,
    versionOf,
}: {
    autoFocus?: boolean;
    compact?: boolean;
    versionOf?: Song;
}) => {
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
    // (0.16.2) Spotify songs pasted so far (a playlist longer than 100 songs comes in as its songs' links)
    const pasted = usePastedList((s) => s.ids);
    const pasteNote = usePastedList((s) => s.note);
    const sending = usePastedList((s) => s.sending);
    // admins and the people they allow: requests can go to Sour Box instead of the library
    const boxAllowed = useBoxAccess();
    const [dest, setDest] = useState<'box' | 'library'>('library');
    const forBox = boxAllowed && dest === 'box';

    if (!url) return null;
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
    const ask = async (askQuery: string, askType: RequestType) => {
        const res = await fetch(`${url}/api/requests`, {
            body: JSON.stringify({
                by: userName.trim() || undefined,
                profile: me?.id,
                query: askQuery,
                type: askType,
            }),
            headers: { 'content-type': 'application/json' },
            method: 'POST',
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || `Hermes Music returned ${res.status}`);
        return json as { imported?: number };
    };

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
            // list as it is now, which also holds when the box was closed meanwhile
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
    // (anywhere in the box: without this only the text boxes take a drop, and those take it by themselves)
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

    const seen = sniff(query);
    const many = type === 'karaoke' || type === 'version' ? 0 : spotifyTrackIds(query).length;
    const chip = many >= 2 ? `${many} Spotify songs` : seen?.label;
    const listOpen = pasted.length > 0 && type !== 'karaoke' && type !== 'version';

    return (
        <div
            className={clsx(styles.smart, compact && styles.smartCompact)}
            onDragOver={forBox ? undefined : onDragOver}
            onDrop={forBox ? undefined : onDrop}
            onPaste={forBox ? undefined : onPaste}
        >
            {boxAllowed && (
                <div className={styles.destRow}>
                    <span className={styles.sub}>Send it to</span>
                    <div aria-label="Where it goes" className={styles.seg} role="group">
                        <button
                            aria-pressed={!forBox}
                            className={clsx(styles.segBtn, !forBox && styles.segOn)}
                            onClick={() => setDest('library')}
                            title="Hermes Music downloads it into the music library"
                            type="button"
                        >
                            Library
                        </button>
                        <button
                            aria-pressed={forBox}
                            className={clsx(styles.segBtn, forBox && styles.segOn)}
                            onClick={() => setDest('box')}
                            title="Only for Sour Box's D&D library: music, ambience, sound effects"
                            type="button"
                        >
                            Sour Box
                        </button>
                    </div>
                </div>
            )}
            {forBox ? (
                <BoxRequest />
            ) : (
                <>
                    <div className={styles.inputRow}>
                        <Icon icon={seen?.link ? 'share' : 'search'} />
                        {chip && <span className={styles.detected}>{chip}</span>}
                        <input
                            aria-label="What to request"
                            autoFocus={autoFocus}
                            data-request-input=""
                            onChange={(e) => setQuery(e.currentTarget.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') void send();
                            }}
                            placeholder={PLACEHOLDER[type]}
                            spellCheck={false}
                            value={query}
                        />
                        <button
                            className={styles.send}
                            disabled={busy || query.trim().length < 2}
                            onClick={() => void send()}
                            type="button"
                        >
                            Request
                        </button>
                    </div>
                    <div aria-label="What it is" className={styles.kinds} role="group">
                        {KINDS.map((k) => (
                            <button
                                aria-pressed={type === k.value}
                                className={clsx(
                                    styles.kind,
                                    type === k.value && styles.kindOn,
                                    seen?.link &&
                                        k.value !== 'karaoke' &&
                                        k.value !== 'version' &&
                                        styles.kindQuiet,
                                )}
                                key={k.value}
                                onClick={() => setType(k.value)}
                                title={
                                    seen?.link && k.value !== 'karaoke' && k.value !== 'version'
                                        ? 'A link says what it is by itself'
                                        : undefined
                                }
                                type="button"
                            >
                                <Icon icon={k.icon} size="sm" />
                                {k.label}
                            </button>
                        ))}
                    </div>
                    {type === 'version' && (
                        <div className={styles.version}>
                            <span className={styles.sub}>
                                Another version of a song you have (a cover, a sped-up edit...): it
                                goes under the song instead of next to it, and plays from the
                                song&apos;s versions.
                            </span>
                            <SongPicker onPick={setBase} picked={base} />
                            <input
                                className={styles.small}
                                onChange={(e) => setLabel(e.currentTarget.value)}
                                placeholder="Its name (optional), e.g. Kasane Teto"
                                value={label}
                            />
                        </div>
                    )}
                    {listOpen && (
                        <div className={styles.pasted}>
                            <div className={styles.pastedText}>
                                <strong>
                                    {`${pasted.length.toLocaleString('en-US')} ${pasted.length === 1 ? 'song' : 'songs'} from Spotify`}
                                </strong>
                                <span className={styles.sub}>{pasteNote}</span>
                            </div>
                            <button
                                className={styles.pill}
                                disabled={busy || sending}
                                onClick={() => usePastedList.setState({ ids: [], note: '' })}
                                type="button"
                            >
                                Clear
                            </button>
                            <button
                                className={styles.pillAccent}
                                disabled={busy || sending}
                                onClick={() => void sendList()}
                                type="button"
                            >
                                {sending
                                    ? 'Sending...'
                                    : pasted.length > LIST_MAX
                                      ? `Request the first ${nextBatch(pasted).length.toLocaleString('en-US')}`
                                      : pasted.length === 1
                                        ? 'Request 1 song'
                                        : `Request all ${pasted.length.toLocaleString('en-US')}`}
                            </button>
                        </div>
                    )}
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
                </>
            )}
        </div>
    );
};
