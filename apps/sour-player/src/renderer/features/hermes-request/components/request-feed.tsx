import clsx from 'clsx';
import { useState } from 'react';

import styles from './request.module.css';

import { RequestCard } from '/@/renderer/features/hermes-request/components/request-card';
import { useHermesRequests } from '/@/renderer/features/hermes-request/components/use-requests';
import { UPDATE_HERMES } from '/@/renderer/features/sour/sour-box/box-api';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';

// The latest requests: Mine (what this profile asked for) or Everyone's, newest first.
export const RequestFeed = ({
    compact,
    limit = 30,
    mineOnly,
}: {
    compact?: boolean;
    limit?: number;
    mineOnly?: boolean;
}) => {
    const requests = useHermesRequests();
    const me = useSourStore((s) => s.me);
    const [who, setWho] = useState<'everyone' | 'mine'>('mine');
    const all = requests.data ?? [];
    const mine = all.filter((r) => !!me && r.profile === me.id);
    const showMine = mineOnly || who === 'mine';
    const list = (showMine ? mine : all).slice(0, limit);
    // a Hermes Music from before request covers: the cards show what each request is instead
    const oldHermes = all.length > 0 && all.every((r) => !('cover' in r));
    return (
        <section className={styles.feed}>
            {!mineOnly && (
                <div className={styles.feedHead}>
                    <h2 className={styles.sectionTitle}>Requests</h2>
                    <div aria-label="Whose requests" className={styles.seg} role="group">
                        <button
                            aria-pressed={who === 'mine'}
                            className={clsx(styles.segBtn, who === 'mine' && styles.segOn)}
                            onClick={() => setWho('mine')}
                            type="button"
                        >
                            Mine
                        </button>
                        <button
                            aria-pressed={who === 'everyone'}
                            className={clsx(styles.segBtn, who === 'everyone' && styles.segOn)}
                            onClick={() => setWho('everyone')}
                            type="button"
                        >
                            Everyone
                        </button>
                    </div>
                </div>
            )}
            {requests.isError ? (
                <div className={styles.empty}>Couldn&apos;t reach Hermes Music.</div>
            ) : !requests.data ? (
                <div className={styles.empty}>Asking Hermes Music...</div>
            ) : !list.length ? (
                <div className={styles.empty}>
                    {showMine
                        ? "You haven't asked for anything lately."
                        : 'Nobody has asked for anything lately.'}
                </div>
            ) : (
                <div className={clsx(styles.cards, compact && styles.cardsCompact)}>
                    {list.map((r) => (
                        <RequestCard compact={compact} key={r.id} r={r} />
                    ))}
                </div>
            )}
            {oldHermes && !compact && (
                <span className={styles.sub}>
                    {`Update Hermes Music to see covers here (${UPDATE_HERMES}).`}
                </span>
            )}
        </section>
    );
};
