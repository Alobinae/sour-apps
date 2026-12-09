import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';

import styles from './sail-home.module.css';
import tokens from './sail-tokens.module.css';

import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { sourApi } from '/@/renderer/features/sour/api/sour-api';
import { ProfileAvatar } from '/@/renderer/features/sour/components/profile-bits';
import { openLeaderboard } from '/@/renderer/features/sour/components/social';
import { Icon } from '/@/shared/components/icon/icon';

const hours = (h: number) => (h >= 10 ? `${Math.round(h)} h` : `${Math.round(h * 10) / 10} h`);

// the week's leaderboard as it comes from Hermes Music (shared with the full list: same query)
export const useLeaderboard = () => {
    const url = useHermesUrl();
    return useQuery({
        enabled: !!url,
        queryFn: () => sourApi.leaderboard(url),
        queryKey: ['leaderboard', url],
        refetchInterval: 60000,
        retry: false,
    });
};

// (0.17) Home's top-right corner: this week's top five listeners. "See all" opens the whole list.
export const HomeLeaderboard = () => {
    const rows = (useLeaderboard().data ?? []).slice(0, 5);
    if (!rows.length) return null;
    return (
        <section aria-label="Leaderboard" className={styles.board}>
            <div className={styles.boardHead}>
                <h2 className={styles.boardTitle}>
                    <Icon icon="trophy" size="md" />
                    Leaderboard
                </h2>
                <button className={tokens.pill} onClick={openLeaderboard} type="button">
                    See all
                </button>
            </div>
            <div className={styles.boardNote}>Hours listened this week</div>
            <ol className={styles.boardList}>
                {rows.map((row, i) => (
                    <li className={clsx(styles.boardRow, i === 0 && styles.first)} key={row.id}>
                        <span className={styles.rank}>{i + 1}</span>
                        <ProfileAvatar profile={row} size={28} />
                        <span className={styles.boardName}>{row.name}</span>
                        <span className={styles.hours}>{hours(row.hours)}</span>
                    </li>
                ))}
            </ol>
        </section>
    );
};
