import { closeModal, openModal } from '@mantine/modals';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';

import styles from './request-button.module.css';

import { isPhoneUi } from '/@/renderer/components/item-list/item-table-list/phone-columns';
import { RequestFeed } from '/@/renderer/features/hermes-request/components/request-feed';
import {
    RequestHelp,
    SmartRequestBox,
    useRequestIntent,
} from '/@/renderer/features/hermes-request/components/smart-request-box';
import { postJson } from '/@/renderer/features/hermes-request/components/use-requests';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { uiOf } from '/@/renderer/features/sour/skins/look-kind';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerSong } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { type Song } from '/@/shared/types/domain-types';

// Request music. 0.17 (Sail): it's a page (request-route.tsx; the phones' Request tab); on computers the
// player bar, Ctrl+Alt+R and the command palette open a quick window with the same box. The older looks keep
// the request window from before 0.17 (request-panel.tsx). The music video tools stay here for now (shown
// folded on the Request page), until the Stage has its own place for them.

// /video from Hermes Music: find (or replace) the music video for the song that's playing. `older`: the
// framed row of the older looks' request window.
export const MusicVideoTools = ({ older }: { older?: boolean }) => {
    const url = useHermesUrl();
    const song = usePlayerSong();
    const queryClient = useQueryClient();
    const [busy, setBusy] = useState(false);
    const sail = useIsSail();

    if (!song) return null;

    const run = (work: () => Promise<string>) => {
        setBusy(true);
        work()
            .then((message) => {
                toast.success({ message });
                queryClient.invalidateQueries({ queryKey: ['hermes-video'] });
            })
            .catch((error: Error) => toast.error({ message: error.message }))
            .finally(() => setBusy(false));
    };

    const find = () =>
        run(async () => {
            const r = await postJson<{ title: string }>(`${url}/api/videos`, {
                query: `${song.artistName} - ${song.name}`,
            });
            return `Found: ${r.title}. It lines up with the song in the background.`;
        });

    const wrong = () =>
        run(async () => {
            const r = await postJson<{ removed?: boolean; title?: string }>(
                `${url}/api/videos/wrong`,
                {
                    artist: song.artistName,
                    title: song.name,
                },
            );
            if (r.removed) return 'No other video matches, so it was removed';
            return 'Trying the next video';
        });

    const addLink = () => openVideoLink(url, `${song.artistName} - ${song.name}`);

    // (0.17) Sail: pill buttons
    if (sail && !older)
        return (
            <div className={styles.tools}>
                <div className={styles.text}>
                    <Text fw={700} size="sm">
                        Music video
                    </Text>
                    <Text isMuted size="xs" truncate>
                        {`${song.name} - ${song.artistName}`}
                    </Text>
                </div>
                <button className={styles.sailPill} disabled={busy} onClick={find} type="button">
                    <Icon icon="search" size={14} />
                    Find video
                </button>
                <button className={styles.sailPill} disabled={busy} onClick={wrong} type="button">
                    <Icon icon="refresh" size={14} />
                    Wrong video
                </button>
                <button className={styles.sailPill} disabled={busy} onClick={addLink} type="button">
                    <Icon icon="plus" size={14} />
                    Add link
                </button>
            </div>
        );

    const radius = older ? undefined : 'xl';
    return (
        <div className={clsx(styles.tools, older && styles.older)}>
            <div className={styles.text}>
                <Text fw={700} size="sm">
                    Music video
                </Text>
                <Text isMuted size="xs" truncate>
                    {`${song.name} - ${song.artistName}`}
                </Text>
            </div>
            <Button disabled={busy} onClick={find} radius={radius} size="xs" variant="default">
                Find video
            </Button>
            <Button disabled={busy} onClick={wrong} radius={radius} size="xs" variant="subtle">
                Wrong video
            </Button>
            <Button disabled={busy} onClick={addLink} radius={radius} size="xs" variant="subtle">
                Add link
            </Button>
        </div>
    );
};

// "Add link": the song (artist - title) and the YouTube link of its music video, when the search
// can't find it or picks the wrong one
const VideoLinkForm = ({
    initialSong,
    onDone,
    url,
}: {
    initialSong: string;
    onDone: () => void;
    url: string;
}) => {
    const [song, setSong] = useState(initialSong);
    const [link, setLink] = useState('');
    const [busy, setBusy] = useState(false);
    const queryClient = useQueryClient();
    const sail = useIsSail();
    const id = useId();
    const save = async () => {
        if (!song.trim() || !link.trim()) return;
        setBusy(true);
        try {
            const r = await postJson<{ artist?: string; song?: string; title: string }>(
                `${url}/api/videos`,
                {
                    query: `${song.trim()} | ${link.trim()}`,
                },
            );
            toast.success({
                message: `Music video added for ${r.artist ? `${r.artist} - ${r.song}` : song.trim()}`,
            });
            queryClient.invalidateQueries({ queryKey: ['hermes-video'] });
            onDone();
        } catch (error) {
            toast.error({ message: (error as Error).message });
        } finally {
            setBusy(false);
        }
    };
    // (0.17) Sail: pill inputs and an accent pill button
    if (sail)
        return (
            <div className={styles.sailForm}>
                <div className={styles.sailField}>
                    <label className={styles.sailLabel} htmlFor={`${id}-song`}>
                        Song (artist - title)
                    </label>
                    <span className={styles.sailHint} id={`${id}-hint`}>
                        As it is in your library, e.g. Sanco the Fox - The Lion&apos;s Mouth
                    </span>
                    <input
                        aria-describedby={`${id}-hint`}
                        className={styles.sailInput}
                        id={`${id}-song`}
                        onChange={(e) => setSong(e.currentTarget.value)}
                        value={song}
                    />
                </div>
                <div className={styles.sailField}>
                    <label className={styles.sailLabel} htmlFor={`${id}-link`}>
                        YouTube link
                    </label>
                    <input
                        className={styles.sailInput}
                        id={`${id}-link`}
                        onChange={(e) => setLink(e.currentTarget.value)}
                        onKeyDown={(e) => e.key === 'Enter' && save()}
                        placeholder="https://www.youtube.com/watch?v=..."
                        value={link}
                    />
                </div>
                <div className={styles.sailFoot}>
                    <button
                        className={styles.sailPrimary}
                        disabled={busy || !song.trim() || !link.trim()}
                        onClick={save}
                        type="button"
                    >
                        {busy && <Icon animate="spin" icon="spinner" size={14} />}
                        Add video
                    </button>
                </div>
            </div>
        );
    return (
        <Stack gap="sm">
            <TextInput
                description="As it is in your library, e.g. Sanco the Fox - The Lion's Mouth"
                label="Song (artist - title)"
                onChange={(e) => setSong(e.currentTarget.value)}
                value={song}
            />
            <TextInput
                label="YouTube link"
                onChange={(e) => setLink(e.currentTarget.value)}
                onKeyDown={(e) => e.key === 'Enter' && save()}
                placeholder="https://www.youtube.com/watch?v=..."
                value={link}
            />
            <Group justify="flex-end">
                <Button
                    disabled={busy || !song.trim() || !link.trim()}
                    loading={busy}
                    onClick={save}
                    variant="filled"
                >
                    Add video
                </Button>
            </Group>
        </Stack>
    );
};

export const openVideoLink = (url: string, song = '') => {
    const id = `video-link-${Date.now()}`;
    openModal({
        children: <VideoLinkForm initialSong={song} onDone={() => closeModal(id)} url={url} />,
        modalId: id,
        title: 'Add a music video',
    });
};

const SHEET = 'request-sheet';

// the quick window (computers): the same box, the last few of my requests, and the way to the page
const RequestSheet = ({ versionOf }: { versionOf?: Song }) => {
    const url = useHermesUrl();
    const navigate = useNavigate();
    if (!url) {
        return (
            <Text isMuted>
                Requests go to Hermes Music. Add its address in Settings &gt; General &gt; Music
                videos first.
            </Text>
        );
    }
    return (
        <div className={styles.sheet}>
            <SmartRequestBox autoFocus compact versionOf={versionOf} />
            <RequestFeed compact limit={3} mineOnly />
            <div className={styles.sheetFoot}>
                <RequestHelp />
                <button
                    className={styles.toPage}
                    onClick={() => {
                        closeModal(SHEET);
                        navigate(AppRoute.REQUEST);
                    }}
                    type="button"
                >
                    All requests
                    <Icon icon="arrowRight" />
                </button>
            </div>
        </div>
    );
};

// (0.15) { versionOf: song } opens it on "Version" with the song attached. Also used as a click handler
// directly (its argument is then the click), so anything else opens it as usual. 0.17 (Sail): phones go to
// the Request page; computers get the quick window (or, on the Request page already, its box). The older
// looks open their request window from before 0.17, on computers and phones.
export const openRequestWindow = (options?: unknown) => {
    const versionOf =
        options && typeof options === 'object' && 'versionOf' in options
            ? (options as { versionOf?: Song }).versionOf
            : undefined;
    if (uiOf(useSourStore.getState().look) !== 'sail') {
        void import('/@/renderer/features/hermes-request/components/request-panel').then((m) =>
            m.openRequestPanel(versionOf),
        );
        return;
    }
    if (isPhoneUi()) {
        useRequestIntent.setState({ at: Date.now(), versionOf });
        window.location.hash = `#${AppRoute.REQUEST}`;
        return;
    }
    if (!versionOf && window.location.hash.startsWith(`#${AppRoute.REQUEST}`)) {
        const box = document.querySelector<HTMLInputElement>('[data-request-input]');
        if (box) {
            box.focus();
            return;
        }
    }
    closeModal(SHEET);
    openModal({
        children: <RequestSheet versionOf={versionOf} />,
        modalId: SHEET,
        size: 'lg',
        title: versionOf ? `Request a version of ${versionOf.name}` : 'Request music',
    });
};

// Player bar: opens the request window.
export const RequestButton = () => (
    <ActionIcon
        icon="plus"
        iconProps={{ size: 'lg' }}
        onClick={(e) => {
            e.stopPropagation();
            openRequestWindow();
        }}
        size="sm"
        tooltip={{ label: 'Request music (Hermes Music)', openDelay: 0 }}
        variant="subtle"
    />
);
