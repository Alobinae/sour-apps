import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { type ComponentProps, useState } from 'react';

import styles from './request.module.css';

import {
    bumpRequest,
    type HermesRequest,
    progressOf,
    statusText,
    voteRequest,
} from '/@/renderer/features/hermes-request/components/use-requests';
import {
    cutNotice,
    nothingNew,
    shortNote,
} from '/@/renderer/features/hermes-request/utils/spotify-list';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { RequestQuestion } from '/@/renderer/features/sour/components/request-question';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { Icon } from '/@/shared/components/icon/icon';

type IconName = ComponentProps<typeof Icon>['icon'];

const TYPE_ICON: Record<string, IconName> = {
    album: 'album',
    artist: 'artist',
    karaoke: 'microphone',
    list: 'playlist',
    playlist: 'playlist',
    profile: 'user',
    song: 'itemSong',
    version: 'related',
};

const TYPE_LABEL: Record<string, string> = {
    album: 'Album',
    artist: 'Artist',
    karaoke: 'Karaoke',
    list: 'List',
    playlist: 'Playlist',
    profile: 'Profile',
    song: 'Song',
    version: 'Version',
};

// the status, for its colour: queued, downloading, added, nothing new, failed, a question, an admin's yes
const tone = (r: HermesRequest) =>
    r.status === 'done'
        ? nothingNew(r)
            ? styles.statusQuiet
            : styles.statusDone
        : r.status === 'failed'
          ? styles.statusFailed
          : r.status === 'working'
            ? styles.statusWorking
            : r.status === 'ask' || r.status === 'approval'
              ? styles.statusAsk
              : styles.statusQuiet;

// One request: its cover (Hermes Music for Sour Player 0.17; else what it is, as an icon), what was asked and
// by whom, how it's going, and what can be done about it (upvote, move to the front, "Is this the song?").
export const RequestCard = ({ compact, r }: { compact?: boolean; r: HermesRequest }) => {
    const url = useHermesUrl();
    const me = useSourStore((s) => s.me);
    const qc = useQueryClient();
    const [broken, setBroken] = useState('');
    const cover = r.cover || r.ask?.cover || '';
    const notice = cutNotice(r);
    const progress = r.status === 'working' ? progressOf(r) : null;
    return (
        <div className={clsx(styles.card, compact && styles.cardCompact)}>
            <div className={styles.cover}>
                {cover && cover !== broken ? (
                    <img
                        alt=""
                        draggable={false}
                        loading="lazy"
                        onError={() => setBroken(cover)}
                        src={cover}
                    />
                ) : (
                    <Icon icon={TYPE_ICON[r.type] ?? 'itemSong'} size="lg" />
                )}
            </div>
            <div className={styles.cardBody}>
                <div className={styles.cardTop}>
                    <div className={styles.cardText}>
                        <span className={styles.cardTitle}>{r.title || r.query}</span>
                        <span className={styles.cardSub}>
                            {[
                                TYPE_LABEL[r.type] ?? r.type,
                                r.artist,
                                r.by && `asked by ${r.by}`,
                                shortNote(r),
                            ]
                                .filter(Boolean)
                                .join(' · ')}
                        </span>
                    </div>
                    <span className={clsx(styles.status, tone(r))}>{statusText(r)}</span>
                </div>
                {progress && (
                    <div
                        aria-label={progress.label}
                        className={styles.progress}
                        role="progressbar"
                        title={progress.label}
                    >
                        <div style={{ width: `${Math.round(progress.share * 100)}%` }} />
                    </div>
                )}
                {notice && <div className={styles.notice}>{notice}</div>}
                {r.status === 'ask' && r.ask && <RequestQuestion ask={r.ask} id={r.id} />}
                {r.status === 'pending' && url && (
                    <div className={styles.cardActions}>
                        {me && (
                            <button
                                className={clsx(
                                    styles.vote,
                                    r.voters?.includes(me.id) && styles.voted,
                                )}
                                onClick={() => void voteRequest(url, me, r, qc)}
                                title="Upvote: the most-wanted downloads go first"
                                type="button"
                            >
                                <Icon icon="arrowUpS" size="sm" />
                                {r.votes ?? 0}
                            </button>
                        )}
                        {!!r.pos && r.pos > 1 && (
                            <button
                                className={styles.vote}
                                onClick={() => bumpRequest(url, r, qc)}
                                title="Move it to the front of the queue"
                                type="button"
                            >
                                <Icon icon="arrowUpToLine" size="sm" />
                                To the front
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};
