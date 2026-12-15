import clsx from 'clsx';

import styles from './sail-disc.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import {
    useIsPlayingRadio,
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { usePlayerSong, usePlayerStatus, usePlayerTimestamp } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';
import { LibraryItem } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

// (0.17) Sail on phones: the record, like the deck's on computers (sail-deck.tsx). The cover (or the station's
// picture) on a black disc that spins while the music plays.
// - small (the mini player): the cover fills the disc, the song's progress is a ring around it
// - label (Now Playing with Sour Studio's "Spinning vinyl"): a big record with the cover as its middle label

const RING_R = 30;
const RING = 2 * Math.PI * RING_R;

// the song's progress around the disc (its own component: it changes every tick, the disc doesn't)
const Ring = ({ live }: { live: boolean }) => {
    const song = usePlayerSong();
    const time = usePlayerTimestamp();
    const duration = song?.duration ? song.duration / 1000 : 0;
    const done = !live && duration ? Math.min(1, Math.max(0, time / duration)) : 0;
    return (
        <svg aria-hidden className={clsx(styles.ring, live && styles.ringLive)} viewBox="0 0 64 64">
            <circle className={clsx(styles.ringTrack, 'sour-deco')} cx="32" cy="32" r={RING_R} />
            {!live && (
                <circle
                    className={styles.ringFill}
                    cx="32"
                    cy="32"
                    r={RING_R}
                    strokeDasharray={RING}
                    strokeDashoffset={RING * (1 - done)}
                />
            )}
        </svg>
    );
};

export const SailDisc = ({
    className,
    variant = 'small',
}: {
    className?: string;
    variant?: 'label' | 'small';
}) => {
    const song = usePlayerSong();
    const status = usePlayerStatus();
    const radio = useIsRadioActive();
    const radioPlaying = useIsPlayingRadio();
    const { currentStationArt } = useRadioPlayer();
    const playing = radio ? radioPlaying : status === PlayerStatus.PLAYING;

    let art;
    if (radio) {
        art =
            currentStationArt?.imageId || currentStationArt?.imageUrl ? (
                <ItemImage
                    className={styles.art}
                    containerClassName={styles.art}
                    enableDebounce={false}
                    enableViewport={false}
                    id={currentStationArt?.imageId ?? undefined}
                    itemType={LibraryItem.RADIO_STATION}
                    serverId={currentStationArt?.serverId}
                    src={currentStationArt?.imageUrl ?? ''}
                    thumbHash={currentStationArt?.thumbHash ?? null}
                    type={variant === 'label' ? 'itemCard' : 'table'}
                />
            ) : (
                <span className={styles.blank}>
                    <Icon icon="radio" size={variant === 'label' ? 40 : 20} />
                </span>
            );
    } else {
        art = song ? (
            <ItemImage
                blurHash={song.blurHash}
                className={clsx(styles.art, PlaybackSelectors.playerCoverArt)}
                containerClassName={styles.art}
                enableDebounce={false}
                enableViewport={false}
                explicitStatus={song.explicitStatus}
                fetchPriority="high"
                id={song.imageId}
                itemType={LibraryItem.SONG}
                serverId={song._serverId}
                thumbHash={song.thumbHash}
                type={variant === 'label' ? 'itemCard' : 'table'}
            />
        ) : (
            <span className={styles.blank}>
                <Icon icon="itemSong" size={variant === 'label' ? 40 : 20} />
            </span>
        );
    }

    return (
        <span
            aria-hidden
            className={clsx(
                styles.disc,
                variant === 'label' ? styles.label : styles.small,
                playing && styles.spinning,
                className,
            )}
        >
            {variant === 'small' && <Ring live={radio} />}
            <span className={clsx(styles.vinyl, 'sour-deco')}>
                <span className={styles.middle}>{art}</span>
                <span className={styles.hole} />
            </span>
        </span>
    );
};
