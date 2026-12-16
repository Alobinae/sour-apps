import clsx from 'clsx';
import { type ReactNode } from 'react';

import styles from './mobile-fullscreen-player-sail.module.css';

import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useSetRating } from '/@/renderer/features/shared/hooks/use-set-rating';
import { BOOSTS } from '/@/renderer/features/sour/loudness/loudness';
import {
    LOUDNESS_HELP,
    useLoudnessNote,
    useLoudnessOff,
    useLoudnessSettings,
} from '/@/renderer/features/sour/loudness/loudness-settings';
import { setNowPlaying } from '/@/renderer/features/sour/mobile/phone-store';
import { PhoneVolume } from '/@/renderer/features/sour/mobile/phone-tabs';
import { isPodcast } from '/@/renderer/features/sour/podcasts/podcast-id';
import { setSpeedPreset, SPEEDS } from '/@/renderer/features/sour/stage/loop';
import { setStageMode } from '/@/renderer/features/sour/stage/stage-look';
import { toggleStage } from '/@/renderer/features/sour/stage/stage-store';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { useSongVideo } from '/@/renderer/features/sour/versions/version-video';
import {
    useCurrentServer,
    useGeneralSettings,
    usePlayerRepeat,
    usePlayerShuffle,
    usePlayerSong,
    useShowRatings,
} from '/@/renderer/store';
import { usePlayerSpeed } from '/@/renderer/store/player.store';
import {
    useSleepTimerActions,
    useSleepTimerActive,
    useSleepTimerMode,
    useSleepTimerRemaining,
} from '/@/renderer/store/sleep-timer.store';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { Modal } from '/@/shared/components/modal/modal';
import { Rating } from '/@/shared/components/rating/rating';
import { LibraryItem, ServerType } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerShuffle } from '/@/shared/types/types';

// (0.17) Sail's Now Playing on phones, "more": a bottom sheet with everything that isn't an everyday button -
// Group Play, the Sour Stage, the music video, shuffle, repeat, jumping back or ahead, the sleep timer, speed,
// volume and your rating. (The Stage keeps its own Look and Sound sheets: scenes, visualizers, reverb, rain.)

const clock = (seconds: number) => {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rest = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
};

// a big tile: an icon over its name (the "Together" row)
const Tile = ({
    icon,
    label,
    note,
    on,
    onClick,
    pixel,
}: {
    icon: keyof typeof AppIcon;
    label: string;
    note?: string;
    on?: boolean;
    onClick: () => void;
    // a drawing from the pixel set by its own name (while the pixel set is on)
    pixel?: string;
}) => (
    <button
        aria-pressed={on === undefined ? undefined : on}
        className={clsx(styles.tile, on && styles.on)}
        onClick={onClick}
        type="button"
    >
        <span className={styles.tileIcon}>
            <Icon fill={on ? 'inherit' : undefined} icon={icon} pixel={pixel} size={20} />
        </span>
        <span className={styles.tileLabel}>{label}</span>
        {note && <span className={styles.tileNote}>{note}</span>}
    </button>
);

// a row of pill choices, one of them picked
const Chip = ({
    children,
    disabled,
    on,
    onClick,
}: {
    children: ReactNode;
    disabled?: boolean;
    on?: boolean;
    onClick: () => void;
}) => (
    <button
        aria-pressed={!!on}
        className={clsx(styles.chip, on && styles.on)}
        disabled={disabled}
        onClick={onClick}
        type="button"
    >
        {children}
    </button>
);

const Section = ({
    children,
    note,
    title,
}: {
    children: ReactNode;
    note?: string;
    title: string;
}) => (
    <section className={styles.section}>
        <h3 className={styles.sectionTitle}>
            {title}
            {note && <span className={styles.sectionNote}>{note}</span>}
        </h3>
        {children}
    </section>
);

// your stars for the song, finger-sized (servers that keep ratings: Navidrome, Subsonic); nothing otherwise
const PhoneRating = () => {
    const server = useCurrentServer();
    const song = usePlayerSong();
    const setRating = useSetRating();
    const rates = server?.type === ServerType.NAVIDROME || server?.type === ServerType.SUBSONIC;
    if (!song?.id || !rates) return null;
    return (
        <Section title="Your rating">
            <div className={styles.rating}>
                <Rating
                    onChange={(rating: number) =>
                        setRating(song._serverId, [song.id], LibraryItem.SONG, rating)
                    }
                    size="xl"
                    value={song.userRating || 0}
                />
            </div>
        </Section>
    );
};

const SleepChips = () => {
    const active = useSleepTimerActive();
    const mode = useSleepTimerMode();
    const { cancelTimer, startEndOfSongTimer, startTimedTimer } = useSleepTimerActions();
    const remaining = useSleepTimerRemaining();
    const note = !active
        ? undefined
        : mode === 'endOfSong'
          ? 'Pauses after this song'
          : mode === 'endOfAlbum'
            ? 'Pauses after this album'
            : `Pauses in ${clock(remaining)}`;
    // (a running timer shows its time left above; a new choice starts it again)
    const minutes = [15, 30, 45, 60];
    return (
        <Section note={note} title="Sleep timer">
            <div className={styles.chips}>
                <Chip on={!active} onClick={cancelTimer}>
                    Off
                </Chip>
                <Chip on={active && mode === 'endOfSong'} onClick={startEndOfSongTimer}>
                    End of song
                </Chip>
                {minutes.map((m) => (
                    <Chip key={m} onClick={() => startTimedTimer(m * 60)}>
                        {m === 60 ? '1 hour' : `${m} min`}
                    </Chip>
                ))}
            </div>
        </Section>
    );
};

// (0.17) under the volume: Even out quiet songs and Boost. On iPhones Hermes Music makes the louder copies, so an
// older Hermes (or none, or one that can't see its music) can't: the choices show greyed out with what they need
const LoudnessChips = () => {
    const { boost, evenOut, setBoost, setEvenOut } = useLoudnessSettings();
    const off = useLoudnessOff();
    const note = useLoudnessNote();
    return (
        <>
            <div className={styles.chips}>
                <Chip disabled={off} on={evenOut && !off} onClick={() => setEvenOut(!evenOut)}>
                    Even out quiet songs
                </Chip>
            </div>
            <div className={styles.chips}>
                <span className={styles.chipsLabel}>Boost</span>
                {BOOSTS.map((db) => (
                    <Chip
                        disabled={off}
                        key={db}
                        on={boost === db && !off}
                        onClick={() => setBoost(db)}
                    >
                        {db ? `+${db}` : 'Off'}
                    </Chip>
                ))}
            </div>
            <p className={styles.levelNote}>{note ?? LOUDNESS_HELP}</p>
        </>
    );
};

// simple mode (Look > Simple): the same sheet without speed and ratings
export const MoreSheet = ({
    onClose,
    opened,
    simple,
}: {
    onClose: () => void;
    opened: boolean;
    simple?: boolean;
}) => {
    const song = usePlayerSong();
    const podcast = isPodcast(song);
    const hidden = useSourStore((s) => s.look.hiddenButtons);
    const showRatings = useShowRatings();
    const shuffle = usePlayerShuffle();
    const repeat = usePlayerRepeat();
    const speed = usePlayerSpeed();
    const speedId = SPEEDS.find((s) => Math.abs(s.speed - speed) < 0.01)?.id ?? 'normal';
    const { skipButtons } = useGeneralSettings();
    const { mediaSkipBackward, mediaSkipForward, setRepeat, toggleShuffle } = usePlayer();
    const groupCode = useGroupPlayStore((s) => s.code);
    // the music video (Hermes Music): only looked for while the sheet is open
    const video = useSongVideo(opened ? song : null).data;

    const handlers = { close: onClose, open: () => undefined, toggle: onClose };
    const stage = (mode?: 'video') => {
        onClose();
        if (mode) setStageMode(mode);
        toggleStage(true);
    };

    return (
        <Modal handlers={handlers} opened={opened} title="More">
            <div className={styles.moreSheet}>
                {!hidden.includes('group') || !hidden.includes('stage') ? (
                    <div className={styles.tiles}>
                        {!hidden.includes('group') && (
                            <Tile
                                icon="groupPlay"
                                label="Group Play"
                                note={groupCode ? 'On' : undefined}
                                on={!!groupCode}
                                onClick={() => {
                                    // the panel opens over the page: Now Playing gets out of the way
                                    onClose();
                                    setNowPlaying(false);
                                    useGroupPlayStore.setState({ panelOpen: true });
                                }}
                            />
                        )}
                        {!hidden.includes('stage') && (
                            <Tile
                                icon="sparkles"
                                label="Sour Stage"
                                onClick={() => stage()}
                                pixel="stage"
                            />
                        )}
                        {!hidden.includes('video') && video && (
                            <Tile
                                icon="musicVideo"
                                label="Music video"
                                onClick={() => stage('video')}
                            />
                        )}
                    </div>
                ) : null}

                <Section title="Playback">
                    <div className={styles.chips}>
                        <Chip on={shuffle !== PlayerShuffle.NONE} onClick={toggleShuffle}>
                            <Icon icon="mediaShuffle" size={16} />
                            Shuffle
                        </Chip>
                        <Chip
                            on={repeat === PlayerRepeat.ALL}
                            onClick={() =>
                                setRepeat(
                                    repeat === PlayerRepeat.ALL
                                        ? PlayerRepeat.NONE
                                        : PlayerRepeat.ALL,
                                )
                            }
                        >
                            <Icon fill="inherit" icon="mediaRepeat" size={16} />
                            Repeat all
                        </Chip>
                        <Chip
                            on={repeat === PlayerRepeat.ONE}
                            onClick={() =>
                                setRepeat(
                                    repeat === PlayerRepeat.ONE
                                        ? PlayerRepeat.NONE
                                        : PlayerRepeat.ONE,
                                )
                            }
                        >
                            <Icon fill="inherit" icon="mediaRepeatOne" size={16} />
                            Repeat this song
                        </Chip>
                    </div>
                    {/* (podcasts have these next to play) */}
                    {!podcast && (
                        <div className={styles.chips}>
                            <Chip disabled={!song} onClick={mediaSkipBackward}>
                                <Icon icon="mediaStepBackward" size={16} />
                                Back {skipButtons.skipBackwardSeconds} s
                            </Chip>
                            <Chip disabled={!song} onClick={mediaSkipForward}>
                                Ahead {skipButtons.skipForwardSeconds} s
                                <Icon icon="mediaStepForward" size={16} />
                            </Chip>
                        </div>
                    )}
                </Section>

                <SleepChips />

                {!simple && (
                    <Section title="Speed">
                        <div className={styles.chips}>
                            {SPEEDS.map((s) => (
                                <Chip
                                    key={s.id}
                                    on={s.id === speedId}
                                    onClick={() => setSpeedPreset(s.id)}
                                >
                                    {s.label}
                                </Chip>
                            ))}
                        </div>
                    </Section>
                )}

                <Section title="Volume">
                    <div className={styles.volume}>
                        <PhoneVolume />
                    </div>
                    <LoudnessChips />
                </Section>

                {showRatings && !podcast && !simple && <PhoneRating />}
            </div>
        </Modal>
    );
};
