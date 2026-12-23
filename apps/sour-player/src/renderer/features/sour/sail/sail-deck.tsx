import clsx from 'clsx';
import formatDuration from 'format-duration';
import {
    type KeyboardEvent as ReactKeyboardEvent,
    type MouseEvent as ReactMouseEvent,
    type ReactNode,
    type PointerEvent as ReactPointerEvent,
    useCallback,
    useEffect,
    useRef,
    useState,
    type WheelEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';

import styles from './sail-deck.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import {
    JOINED_ARTISTS_MUTED_PROPS,
    JoinedArtists,
} from '/@/renderer/features/albums/components/joined-artists';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { GroupPlayButton } from '/@/renderer/features/group-play/components/group-play-button';
import { GroupSeekMarks } from '/@/renderer/features/group-play/components/group-room';
import { PlayCounter } from '/@/renderer/features/hermes-plays/components/play-counter';
import { RequestButton } from '/@/renderer/features/hermes-request/components/request-button';
import { HermesUpdateButton } from '/@/renderer/features/hermes-update/components/hermes-update-button';
import { MusicVideoButton } from '/@/renderer/features/hermes-video/components/music-video-button';
import { DlnaCastButton } from '/@/renderer/features/player/components/dlna-cast-button';
import { DlnaVolumeButton } from '/@/renderer/features/player/components/dlna/volume-button';
import { PlayerConfig } from '/@/renderer/features/player/components/player-config';
import { CustomPlayerbarSlider } from '/@/renderer/features/player/components/playerbar-slider';
import {
    AutoDJButton,
    FavoriteButton,
    RatingButton,
    SourWatchers,
} from '/@/renderer/features/player/components/right-controls';
import { SleepTimerButton } from '/@/renderer/features/player/components/sleep-timer-button';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    useIsPlayingRadio,
    useIsRadioActive,
    useRadioControls,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { useAudioDevices } from '/@/renderer/features/settings/components/playback/audio-settings';
import { AlongHost } from '/@/renderer/features/sour/components/along-extras';
import { NoteMarks } from '/@/renderer/features/sour/components/extras10';
import { FeedbackButton } from '/@/renderer/features/sour/components/feedback';
import {
    FriendChips,
    MiniPlayerButton,
    NextUpHint,
    useQueuePeek,
} from '/@/renderer/features/sour/components/look';
import { PeopleButton } from '/@/renderer/features/sour/components/people';
import { PlaybackTools } from '/@/renderer/features/sour/components/playback10';
import { ListenAlong } from '/@/renderer/features/sour/components/social';
import { SourStudioButton } from '/@/renderer/features/sour/components/sour-studio';
import { isPodcast } from '/@/renderer/features/sour/podcasts/podcast-id';
import {
    type BubbleId,
    cleanOrder,
    DEFAULT_ORDER,
    MAX_PINS,
    resetDeckOrder,
    setTrayOpen,
    togglePin,
    useBubbleDrag,
    useDeckLayout,
} from '/@/renderer/features/sour/sail/deck-layout';
import {
    SourStageButton,
    toggleStage,
    useStageOpen,
} from '/@/renderer/features/sour/stage/sour-stage';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { VersionPill } from '/@/renderer/features/sour/versions/version-picker';
import { PlayerBarVisualizer } from '/@/renderer/features/sour/visualizer/sour-visualizer';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useAppStoreActions,
    useHotkeySettings,
    usePlaybackSettings,
    usePlaybackType,
    usePlayerMuted,
    usePlayerRepeat,
    usePlayerShuffle,
    usePlayerSong,
    usePlayerStatus,
    usePlayerTimestamp,
    usePlayerVolume,
    useSettingsStoreActions,
    useShowFavorites,
    useShowRatings,
    useSidebarRightExpanded,
    useVolumeWheelStep,
} from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Popover } from '/@/shared/components/popover/popover';
import { Select } from '/@/shared/components/select/select';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';
import { useThrottledCallback } from '/@/shared/hooks/use-throttled-callback';
import { useThrottledValue } from '/@/shared/hooks/use-throttled-value';
import { LibraryItem } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerShuffle, PlayerStatus, PlayerType } from '/@/shared/types/types';

// The deck (0.17): Sail's player is not a bar. It is two floating pieces at the bottom of the window:
// - the record: the cover as a spinning disc with the song's progress as a ring around it (click the disc to
//   play or pause), the title (opens the Sour Stage) and the artist, a small seek line with the times, and
//   previous / next;
// - the dock, a small pill beside it: favourite, lyrics, the queue, volume and "more". Shuffle and repeat live
//   in "more" and show up in the dock while they're on.
// The invisible helpers that used to live in the player bar (SourWatchers, listen along, the Hermes Music
// update) are mounted here, once.
export const SailDeck = () => {
    const hidden = useSourStore((s) => s.look.hiddenButtons);
    // Simple mode: play, request music, lyrics, favourite, queue and volume only
    const simple = useSourStore((s) => !!s.look.simple);
    const show = (id: string) => !hidden.includes(id) && (!simple || id === 'request');
    const showFavorites = useShowFavorites();
    const song = usePlayerSong();
    const podcast = isPodcast(song);
    const radio = useIsRadioActive();
    const playbackType = usePlaybackType();
    const { bindings } = useHotkeySettings();

    // the "full screen player" shortcut opens the Sour Stage here
    useHotkeys([
        [
            bindings.toggleFullscreenPlayer.allowGlobal
                ? ''
                : bindings.toggleFullscreenPlayer.hotkey,
            () => toggleStage(),
        ],
    ]);

    const order = cleanOrder(useDeckLayout((s) => s.order));
    const { bind, shown } = useBubbleDrag(order);

    const bubbles: Record<BubbleId, ReactNode> = {
        dock: (
            <div className={styles.dock} key="dock" {...bind('dock')}>
                <div className={styles.helpers}>
                    <HermesUpdateButton />
                    <ListenAlong />
                    <AlongHost />
                </div>
                {!radio && <ModeChips />}
                {simple && show('request') && <RequestButton />}
                {showFavorites && !podcast && !radio && <FavoriteButton />}
                <LyricsButton />
                <QueueButton />
                {playbackType === PlayerType.DLNA ? <DlnaVolumeButton /> : <VolumeButton />}
                {!simple && <More show={show} />}
            </div>
        ),
        // your own bubble: up to 5 buttons pinned from "more" (not in simple mode)
        pins: simple ? null : <PinsBubble bind={bind('pins')} key="pins" show={show} />,
        record: (
            <div className={styles.record} data-sail-now key="record" {...bind('record')}>
                <Disc />
                <Details />
                {!radio && <Skips />}
            </div>
        ),
    };

    return (
        <>
            {/* outside the glass: its blur would pin the floating video and drawers to the deck */}
            <SourWatchers />
            <section
                aria-label="Player"
                className={clsx(styles.deck, PlaybackSelectors.mediaPlayer)}
                id="sail-deck"
            >
                {shown.map((id) => bubbles[id])}
            </section>
        </>
    );
};

// ---------- the record: disc, names, seek line, previous / next ----------
const RING_R = 30;
const RING = 2 * Math.PI * RING_R;

// the disc: the cover (or the station's picture), spinning while it plays; play / pause on click
const Disc = () => {
    const { t } = useTranslation();
    const song = usePlayerSong();
    const status = usePlayerStatus();
    const { mediaTogglePlayPause } = usePlayer();
    const radio = useIsRadioActive();
    const radioPlaying = useIsPlayingRadio();
    const { currentStationArt, currentStreamUrl } = useRadioPlayer();
    const { pause, play } = useRadioControls();

    const paused = radio ? !radioPlaying : status !== PlayerStatus.PLAYING;
    const toggle = () => {
        if (!radio) mediaTogglePlayPause();
        else if (radioPlaying) pause();
        else if (currentStreamUrl) play();
    };
    const songMenu = (e: ReactMouseEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        if (!song || radio) return;
        ContextMenuController.call({ cmd: { items: [song], type: LibraryItem.SONG }, event: e });
    };
    const label = paused ? t('player.play') : t('player.pause');

    let art: ReactNode;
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
                    type="table"
                />
            ) : (
                <span className={styles.artBlank}>
                    <Icon icon="radio" pixel="online" size={22} />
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
                type="table"
            />
        ) : (
            <span className={styles.artBlank}>
                <Icon icon="itemSong" pixel="note" size={22} />
            </span>
        );
    }

    return (
        <Tooltip label={label} openDelay={400}>
            <button
                aria-label={label}
                className={clsx(
                    styles.disc,
                    paused ? styles.paused : styles.spinning,
                    paused
                        ? PlaybackSelectors.playerStatePaused
                        : PlaybackSelectors.playerStatePlaying,
                )}
                disabled={radio ? !currentStreamUrl : !song}
                onClick={toggle}
                onContextMenu={songMenu}
                type="button"
            >
                <Ring radio={radio} />
                <span className={clsx(styles.vinyl, 'sour-deco')}>
                    {art}
                    <span className={styles.hole} />
                </span>
                <span className={styles.glyph}>
                    <Icon fill="inherit" icon={paused ? 'mediaPlay' : 'mediaPause'} size={20} />
                </span>
            </button>
        </Tooltip>
    );
};

// the song's progress as a ring around the disc (its own component: it changes every tick, the disc doesn't)
const Ring = ({ radio }: { radio: boolean }) => {
    const song = usePlayerSong();
    const time = usePlayerTimestamp();
    const duration = song?.duration ? song.duration / 1000 : 0;
    const done = !radio && duration ? Math.min(1, Math.max(0, time / duration)) : 0;
    // only a real jump (a seek, a new song) sweeps; normal playback steps a fraction of a pixel per tick, and a
    // transition restarted every tick repainted the ring on every frame
    const [prev, setPrev] = useState(done);
    const [jumps, setJumps] = useState(0);
    const [jumping, setJumping] = useState(false);
    if (prev !== done) {
        setPrev(done);
        if (Math.abs(done - prev) * RING > 2) {
            setJumps(jumps + 1);
            setJumping(true);
        }
    }
    // the sweep keeps its transition until it has finished (a tick in the middle would cut it short)
    useEffect(() => {
        if (!jumps) return undefined;
        const t = setTimeout(() => setJumping(false), 320);
        return () => clearTimeout(t);
    }, [jumps]);
    return (
        <svg
            aria-hidden
            className={clsx(styles.ring, radio && styles.ringLive)}
            viewBox="0 0 64 64"
        >
            <circle className={clsx(styles.ringTrack, 'sour-deco')} cx="32" cy="32" r={RING_R} />
            {!radio && (
                <circle
                    className={styles.ringFill}
                    cx="32"
                    cy="32"
                    data-jump={jumping || undefined}
                    r={RING_R}
                    strokeDasharray={RING}
                    strokeDashoffset={RING * (1 - done)}
                />
            )}
        </svg>
    );
};

// the title (opens the Sour Stage), the artist and the seek line (radio: what's on and a LIVE tag)
const Details = () => {
    const { t } = useTranslation();
    const song = usePlayerSong();
    const radio = useIsRadioActive();
    const { metadata, stationName } = useRadioPlayer();
    const stageOpen = useStageOpen();

    const songMenu = (e: ReactMouseEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        if (!song || radio) return;
        ContextMenuController.call({ cmd: { items: [song], type: LibraryItem.SONG }, event: e });
    };

    if (radio) {
        return (
            <div className={styles.details}>
                <div className={styles.names}>
                    <span className={clsx(styles.title, PlaybackSelectors.songTitle)}>
                        {metadata?.title || stationName || t('page.sidebar.radio')}
                    </span>
                    <span className={clsx(styles.artist, PlaybackSelectors.songArtist)}>
                        {metadata?.artist || (metadata?.title ? stationName : 'Live radio')}
                    </span>
                </div>
                <span className={styles.liveTag}>LIVE</span>
            </div>
        );
    }

    return (
        <div className={styles.details}>
            <div className={styles.names}>
                <div className={styles.titleRow}>
                    {/* (0.15) the version you're hearing, when the song has others */}
                    {song && <VersionPill />}
                    {song ? (
                        <Tooltip
                            label={stageOpen ? 'Close the Sour Stage' : 'Open the Sour Stage'}
                            openDelay={500}
                        >
                            <button
                                className={clsx(styles.title, PlaybackSelectors.songTitle)}
                                onClick={() => toggleStage()}
                                onContextMenu={songMenu}
                                type="button"
                            >
                                {song.name}
                                {song.trackSubtitle && (
                                    <span className={styles.subtitle}> ({song.trackSubtitle})</span>
                                )}
                            </button>
                        </Tooltip>
                    ) : (
                        <span className={styles.title}>Nothing playing</span>
                    )}
                </div>
                <div className={clsx(styles.artist, PlaybackSelectors.songArtist)}>
                    {song ? (
                        <>
                            <JoinedArtists
                                artistName={song.artistName || ''}
                                artists={song.artists || []}
                                linkProps={{ ...JOINED_ARTISTS_MUTED_PROPS.linkProps, size: 'sm' }}
                                rootTextProps={{
                                    ...JOINED_ARTISTS_MUTED_PROPS.rootTextProps,
                                    className: styles.artistText,
                                    size: 'sm',
                                }}
                            />
                            {/* (podcasts have no album page) */}
                            {song.album && song.albumId && (
                                <>
                                    {song.artistName && ' · '}
                                    <Text
                                        component={Link}
                                        isLink
                                        to={generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                                            albumId: song.albumId,
                                        })}
                                        {...JOINED_ARTISTS_MUTED_PROPS.linkProps}
                                        size="sm"
                                    >
                                        {song.album}
                                    </Text>
                                </>
                            )}
                        </>
                    ) : (
                        <span>Pick something to play</span>
                    )}
                </div>
            </div>
            <Seek />
        </div>
    );
};

const Skips = () => {
    const { t } = useTranslation();
    const { mediaNext, mediaPrevious } = usePlayer();
    return (
        <div className={styles.skips}>
            <DeckButton
                className={styles.skip}
                label={t('player.previous')}
                onClick={(e) => mediaPrevious(e.altKey)}
            >
                <Icon fill="inherit" icon="mediaPrevious" size={18} />
            </DeckButton>
            <DeckButton
                className={styles.skip}
                label={t('player.next')}
                onClick={(e) => mediaNext(e.altKey)}
            >
                <Icon fill="inherit" icon="mediaNext" size={18} />
            </DeckButton>
        </div>
    );
};

// shuffle and repeat: switches in "more"; while one is on it also sits in the dock (a click there turns it off)
const ShuffleSwitch = () => {
    const shuffle = usePlayerShuffle();
    const { toggleShuffle } = usePlayer();
    const on = shuffle !== PlayerShuffle.NONE;
    return (
        <DeckButton active={on} label={on ? 'Shuffle is on' : 'Shuffle'} onClick={toggleShuffle}>
            <Icon icon="mediaShuffle" size={16} />
        </DeckButton>
    );
};

const RepeatSwitch = () => {
    const repeat = usePlayerRepeat();
    const { toggleRepeat } = usePlayer();
    return (
        <DeckButton
            active={repeat !== PlayerRepeat.NONE}
            label={
                repeat === PlayerRepeat.NONE
                    ? 'Repeat'
                    : repeat === PlayerRepeat.ALL
                      ? 'Repeating the queue'
                      : 'Repeating this song'
            }
            onClick={toggleRepeat}
        >
            <Icon icon={repeat === PlayerRepeat.ONE ? 'mediaRepeatOne' : 'mediaRepeat'} size={16} />
        </DeckButton>
    );
};

const ModeChips = () => {
    // (pinned to your bubble: it's already there)
    const pins = useDeckLayout((s) => s.pins);
    const shuffleOn = usePlayerShuffle() !== PlayerShuffle.NONE && !pins.includes('shuffle');
    const repeatOn = usePlayerRepeat() !== PlayerRepeat.NONE && !pins.includes('repeat');
    if (!shuffleOn && !repeatOn) return null;
    return (
        <div className={styles.chips}>
            {shuffleOn && <ShuffleSwitch />}
            {repeatOn && <RepeatSwitch />}
        </div>
    );
};

const DeckButton = ({
    active,
    children,
    className,
    disabled,
    label,
    onClick,
}: {
    active?: boolean;
    children: ReactNode;
    className?: string;
    disabled?: boolean;
    label: string;
    onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void;
}) => (
    <Tooltip label={label} openDelay={400}>
        <button
            aria-label={label}
            aria-pressed={active}
            className={clsx(styles.button, className, active && styles.on)}
            disabled={disabled}
            onClick={onClick}
            type="button"
        >
            {children}
        </button>
    </Tooltip>
);

// ---------- right: lyrics, queue, volume ----------
// lyrics live in the Sour Stage (synced lyrics, karaoke, timing and other sources)
const LyricsButton = () => {
    const { t } = useTranslation();
    const open = useStageOpen();
    return (
        <DeckButton
            active={open}
            label={`${t('player.lyrics')} (Sour Stage)`}
            onClick={() => toggleStage()}
        >
            <Icon icon="microphone" pixel="lyrics" size={18} />
        </DeckButton>
    );
};

const QueueButton = () => {
    const { t } = useTranslation();
    const open = useSidebarRightExpanded();
    const { setSideBar } = useAppStoreActions();
    const { bindings } = useHotkeySettings();
    const peek = useQueuePeek();
    const toggle = useCallback(() => setSideBar({ rightExpanded: !open }), [open, setSideBar]);
    useHotkeys([[bindings.toggleQueue.isGlobal ? '' : bindings.toggleQueue.hotkey, toggle]]);
    return (
        <DeckButton
            active={open}
            label={peek ? `${t('player.viewQueue')} - ${peek}` : t('player.viewQueue')}
            onClick={toggle}
        >
            <Icon icon="queue" size={18} />
        </DeckButton>
    );
};

const VolumeButton = () => {
    const { t } = useTranslation();
    const { bindings } = useHotkeySettings();
    const volume = usePlayerVolume();
    const muted = usePlayerMuted();
    const step = useVolumeWheelStep();
    const { decreaseVolume, increaseVolume, mediaToggleMute, setVolume } = usePlayer();
    const [open, setOpen] = useState(false);

    // the slider moves at once; the player follows a moment later (like the old player bar)
    const [value, setValue] = useState(volume);
    const throttled = useThrottledValue(value, 100);
    useEffect(() => {
        setVolume(throttled);
    }, [setVolume, throttled]);
    useEffect(() => {
        setValue(volume);
    }, [volume]);

    const down = useThrottledCallback(() => decreaseVolume(step), 100);
    const up = useThrottledCallback(() => increaseVolume(step), 100);
    useHotkeys([
        [bindings.volumeDown.isGlobal ? '' : bindings.volumeDown.hotkey, down],
        [bindings.volumeUp.isGlobal ? '' : bindings.volumeUp.hotkey, up],
        [bindings.volumeMute.isGlobal ? '' : bindings.volumeMute.hotkey, mediaToggleMute],
    ]);

    const onWheel = (e: WheelEvent<HTMLElement>) => {
        const louder = e.deltaY < 0 || e.deltaX < 0;
        setVolume(Math.max(0, Math.min(100, volume + (louder ? step : -step))));
    };

    const icon = muted || volume === 0 ? 'volumeMute' : volume > 50 ? 'volumeMax' : 'volumeNormal';
    return (
        <Popover onChange={setOpen} opened={open} position="top" width={260} withArrow={false}>
            <Popover.Target>
                <button
                    aria-label={muted ? t('player.muted') : `Volume ${volume}`}
                    aria-pressed={open}
                    className={clsx(styles.button, open && styles.on)}
                    onClick={() => setOpen((o) => !o)}
                    onWheel={onWheel}
                    title={muted ? t('player.muted') : `Volume ${volume}`}
                    type="button"
                >
                    <Icon color={muted ? 'muted' : undefined} icon={icon} size={18} />
                </button>
            </Popover.Target>
            <Popover.Dropdown className={styles.pop}>
                <div className={styles.volumeRow} onWheel={onWheel}>
                    <button
                        aria-label={muted ? 'Unmute' : 'Mute'}
                        className={styles.button}
                        onClick={mediaToggleMute}
                        type="button"
                    >
                        <Icon color={muted ? 'muted' : undefined} icon={icon} size={18} />
                    </button>
                    <CustomPlayerbarSlider
                        max={100}
                        min={0}
                        onChange={setValue}
                        style={{ flex: 1 }}
                        value={value}
                    />
                    <span className={styles.volumeValue}>{muted ? 'Off' : value}</span>
                </div>
                {open && <OutputPicker />}
            </Popover.Dropdown>
        </Popover>
    );
};

// where the sound comes out (the old volume button's right-click menu)
const OutputPicker = () => {
    const playbackType = usePlaybackType();
    const playback = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();
    const devices = useAudioDevices(playbackType);
    if (!devices.length) return null;
    const current =
        playbackType === PlayerType.LOCAL ? playback.mpvAudioDeviceId : playback.audioDeviceId;
    return (
        <Select
            comboboxProps={{ withinPortal: false }}
            data={[
                { label: 'System default', value: '' },
                // (outputs without an id can't be picked: Windows gives them out that way before a page may
                // list them)
                ...devices
                    .filter((d) => d.value)
                    .map((d) => ({ label: d.label || d.value, value: d.value })),
            ]}
            label="Sound comes out of"
            mt="sm"
            onChange={(v) =>
                setSettings({
                    playback:
                        playbackType === PlayerType.LOCAL
                            ? { mpvAudioDeviceId: v || null }
                            : { audioDeviceId: v || null },
                })
            }
            size="xs"
            value={current || ''}
        />
    );
};

// ---------- more: everything that isn't an everyday button ----------
const More = ({ show }: { show: (id: string) => boolean }) => {
    const open = useDeckLayout((s) => s.trayOpen);
    const setOpen = setTrayOpen;
    const ref = useRef<HTMLDivElement>(null);
    const [left, setLeft] = useState(false);
    const showRatings = useShowRatings();
    const podcast = isPodcast(usePlayerSong());
    const rating = showRatings && !podcast;

    // a click outside closes it (not in its own pop-ups: sleep timer, tools, Auto DJ...)
    useEffect(() => {
        if (!open) return undefined;
        // the tray hangs to the left of the button; with the dock moved to the left there's no room for that
        const box = ref.current?.getBoundingClientRect();
        setLeft(!!box && box.right < 430);
        const onClick = (e: MouseEvent) => {
            const target = e.target as HTMLElement | null;
            if (!target?.isConnected || ref.current?.contains(target)) return;
            if (target.closest('[data-portal], [role="dialog"], [data-pins-add]')) return;
            setOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        document.addEventListener('click', onClick, true);
        window.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('click', onClick, true);
            window.removeEventListener('keydown', onKey);
        };
    }, [open, setOpen]);

    return (
        <div className={styles.more} ref={ref}>
            <DeckButton
                active={open}
                label={open ? 'Fewer buttons' : 'More: Group Play, Stage, sleep timer, speed...'}
                onClick={() => setOpen((o) => !o)}
            >
                <Icon icon="ellipsisHorizontal" size={18} />
            </DeckButton>
            {open ? (
                <Tray left={left} onClose={() => setOpen(false)} rating={rating} show={show} />
            ) : (
                rating && (
                    // the rating shortcuts (Ctrl 1-5...) live in the rating stars, so they stay mounted
                    <div hidden>
                        <RatingButton />
                    </div>
                )
            )}
        </div>
    );
};

// everything "more" offers; any of them can be pinned to your bubble
interface DeckTool {
    group: 'playback' | 'together';
    id: string;
    label: string;
    node: () => ReactNode;
    // it opens a panel, window or page of its own (the tray gets out of the way)
    opens?: boolean;
    // its switch in Sour Studio > hidden buttons (and simple mode)
    showId?: string;
}

const DECK_TOOLS: DeckTool[] = [
    {
        group: 'together',
        id: 'group',
        label: 'Group Play',
        node: () => <GroupPlayButton />,
        opens: true,
        showId: 'group',
    },
    {
        group: 'together',
        id: 'request',
        label: 'Request',
        node: () => <RequestButton />,
        opens: true,
        showId: 'request',
    },
    {
        group: 'together',
        id: 'stage',
        label: 'Sour Stage',
        node: () => <SourStageButton />,
        opens: true,
        showId: 'stage',
    },
    {
        group: 'together',
        id: 'video',
        label: 'Video',
        node: () => <MusicVideoButton />,
        opens: true,
        showId: 'video',
    },
    {
        group: 'together',
        id: 'people',
        label: 'People',
        node: () => <PeopleButton />,
        opens: true,
        showId: 'people',
    },
    {
        group: 'together',
        id: 'mini',
        label: 'Mini player',
        node: () => <MiniPlayerButton />,
        opens: true,
        showId: 'mini',
    },
    { group: 'playback', id: 'shuffle', label: 'Shuffle', node: () => <ShuffleSwitch /> },
    { group: 'playback', id: 'repeat', label: 'Repeat', node: () => <RepeatSwitch /> },
    { group: 'playback', id: 'sleep', label: 'Sleep timer', node: () => <SleepTimerButton /> },
    { group: 'playback', id: 'speed', label: 'Speed and sound', node: () => <PlayerConfig /> },
    { group: 'playback', id: 'tools', label: 'Tools', node: () => <PlaybackTools /> },
    { group: 'playback', id: 'autodj', label: 'Auto DJ', node: () => <AutoDJButton /> },
    { group: 'playback', id: 'cast', label: 'Cast', node: () => <DlnaCastButton /> },
    {
        group: 'playback',
        id: 'studio',
        label: 'Sour Studio',
        node: () => <SourStudioButton />,
        opens: true,
        showId: 'studio',
    },
    {
        group: 'playback',
        id: 'feedback',
        label: 'Feedback',
        node: () => <FeedbackButton />,
        opens: true,
    },
];

const toolShown = (tool: DeckTool, show: (id: string) => boolean) =>
    !tool.showId || show(tool.showId);

// ---------- your bubble: the buttons you pinned, growing smoothly up to 5 ----------
const PinsBubble = ({
    bind,
    show,
}: {
    bind: ReturnType<ReturnType<typeof useBubbleDrag>['bind']>;
    show: (id: string) => boolean;
}) => {
    const pins = useDeckLayout((s) => s.pins);
    const tools = pins
        .map((id) => DECK_TOOLS.find((t) => t.id === id))
        .filter((t): t is DeckTool => !!t && toolShown(t, show));
    const inner = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState<number | undefined>(undefined);

    // the bubble's width follows what's inside it, so it can grow and shrink smoothly
    useEffect(() => {
        const el = inner.current;
        if (!el) return undefined;
        // (+2: the bubble's border)
        const measure = () => setWidth(Math.ceil(el.scrollWidth) + 2);
        measure();
        const watcher = new ResizeObserver(measure);
        watcher.observe(el);
        return () => watcher.disconnect();
    }, []);

    const full = pins.length >= MAX_PINS;
    return (
        <div
            className={clsx(styles.dock, styles.pins, !tools.length && styles.pinsEmpty)}
            style={{ width }}
            {...bind}
        >
            <div className={styles.pinsInner} ref={inner}>
                {tools.map((tool) => (
                    <span className={styles.pinSlot} key={tool.id}>
                        {tool.node()}
                    </span>
                ))}
                {!full && (
                    <span className={styles.pinSlot} data-pins-add>
                        <DeckButton
                            className={styles.pinsAdd}
                            label={
                                tools.length
                                    ? `Pin more buttons here (${pins.length} of ${MAX_PINS}): open More and click a pin`
                                    : `Your bubble: pin up to ${MAX_PINS} buttons from More here`
                            }
                            onClick={() => setTrayOpen(true)}
                        >
                            <Icon icon="plus" size={16} />
                        </DeckButton>
                    </span>
                )}
            </div>
        </div>
    );
};

const Tray = ({
    left,
    onClose,
    rating,
    show,
}: {
    left: boolean;
    onClose: () => void;
    rating: boolean;
    show: (id: string) => boolean;
}) => {
    const visualizer = useSourStore((s) => s.look.barVisualizer);
    const pins = useDeckLayout((s) => s.pins);
    const moved = cleanOrder(useDeckLayout((s) => s.order)).join() !== DEFAULT_ORDER.join();
    const full = pins.length >= MAX_PINS;

    const tile = (tool: DeckTool) => {
        const pinned = pins.includes(tool.id);
        return (
            <div
                className={clsx(styles.tile, pinned && styles.tilePinned)}
                key={tool.id}
                onClick={(e) => {
                    // the whole tile works, not only its button
                    if ((e.target as HTMLElement).closest('button, a, input, [role="slider"]'))
                        return;
                    e.currentTarget.querySelector<HTMLButtonElement>('button')?.click();
                }}
                // capture: some of these buttons stop the click from bubbling; later: a click on the tile's label
                // clicks its button, which must still be there
                onClickCapture={(e) => {
                    if (!tool.opens || (e.target as HTMLElement).closest('[data-pin]')) return;
                    window.setTimeout(onClose, 0);
                }}
            >
                <span className={styles.slot}>{tool.node()}</span>
                <span className={styles.tileLabel}>{tool.label}</span>
                <button
                    aria-label={pinned ? `Unpin ${tool.label}` : `Pin ${tool.label} to your bubble`}
                    aria-pressed={pinned}
                    className={clsx(styles.pin, pinned && styles.pinOn)}
                    data-pin
                    disabled={!pinned && full}
                    onClick={(e) => {
                        e.stopPropagation();
                        togglePin(tool.id);
                    }}
                    title={
                        pinned
                            ? 'Unpin it from your bubble'
                            : full
                              ? `Your bubble is full (${MAX_PINS}): unpin one first`
                              : 'Pin it to your bubble'
                    }
                    type="button"
                >
                    <Icon icon={pinned ? 'unpin' : 'pin'} size={11} />
                </button>
            </div>
        );
    };
    const group = (name: DeckTool['group']) =>
        DECK_TOOLS.filter((tool) => tool.group === name && toolShown(tool, show)).map(tile);

    return (
        <div className={clsx(styles.tray, left && styles.trayLeft)} role="group">
            {visualizer && (
                <div className={styles.trayViz}>
                    <PlayerBarVisualizer />
                </div>
            )}
            <span className={styles.trayHeading}>Together</span>
            <div className={styles.tiles}>{group('together')}</div>
            <span className={styles.trayHeading}>Playback</span>
            <div className={styles.tiles}>{group('playback')}</div>
            <div className={styles.trayPins}>
                <Icon icon="pin" size={12} />
                <span>
                    Your bubble: {pins.length} of {MAX_PINS} pinned. Drag the bubbles to move them
                    around.
                </span>
                {moved && (
                    <button className={styles.trayLink} onClick={resetDeckOrder} type="button">
                        Put them back
                    </button>
                )}
            </div>
            {rating && (
                <div className={styles.trayRating}>
                    <span className={styles.trayHeading}>Your rating</span>
                    <RatingButton />
                </div>
            )}
            <div className={styles.trayInfo}>
                <PlayCounter />
                <NextUpHint />
                <FriendChips />
            </div>
        </div>
    );
};

// ---------- the seek line under the names ----------
const SEEK_RESOLVE_MS = 1000;

const Seek = () => {
    const song = usePlayerSong();
    const duration = song?.duration ? song.duration / 1000 : 0;
    const time = usePlayerTimestamp();
    const { mediaSeekToTimestamp } = usePlayer();
    const trackRef = useRef<HTMLDivElement>(null);
    const [drag, setDrag] = useState<null | number>(null);
    const [hover, setHover] = useState<null | { t: number; x: number }>(null);
    // after letting go, the line stays where you put it until the player gets there
    const [pending, setPending] = useState<null | number>(null);
    const releasedAt = useRef(0);

    useEffect(() => {
        if (pending === null) return undefined;
        if (Math.abs(time - pending) < 0.5 || Date.now() - releasedAt.current > SEEK_RESOLVE_MS) {
            setPending(null);
            return undefined;
        }
        const timer = window.setTimeout(() => setPending(null), SEEK_RESOLVE_MS);
        return () => window.clearTimeout(timer);
    }, [pending, time]);

    const at = (clientX: number) => {
        const rect = trackRef.current?.getBoundingClientRect();
        if (!rect || !rect.width) return { t: 0, x: 0 };
        const x = Math.min(rect.width, Math.max(0, clientX - rect.left));
        return { t: (x / rect.width) * duration, x };
    };

    const seek = (seconds: number) => {
        releasedAt.current = Date.now();
        setPending(seconds);
        mediaSeekToTimestamp(seconds);
    };

    const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!duration || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(at(e.clientX).t);
    };
    const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!duration) return;
        const point = at(e.clientX);
        setHover(point);
        if (drag !== null) setDrag(point.t);
    };
    const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (drag === null) return;
        seek(at(e.clientX).t);
        setDrag(null);
    };
    const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        if (!duration) return;
        const now = pending ?? time;
        if (e.key === 'ArrowLeft') seek(Math.max(0, now - 5));
        else if (e.key === 'ArrowRight') seek(Math.min(duration, now + 5));
        else return;
        e.preventDefault();
    };

    const shown = drag ?? pending ?? time;
    const pct = duration ? Math.min(100, (shown / duration) * 100) : 0;

    return (
        <div
            className={clsx(styles.seek, (hover || drag !== null) && styles.live)}
            data-sail-progress
        >
            <span className={styles.time}>{formatDuration(Math.min(shown, duration) * 1000)}</span>
            <div
                aria-label="Seek"
                aria-valuemax={Math.round(duration)}
                aria-valuemin={0}
                aria-valuenow={Math.round(shown)}
                aria-valuetext={`${formatDuration(shown * 1000)} of ${formatDuration(duration * 1000)}`}
                className={styles.track}
                onKeyDown={onKeyDown}
                onLostPointerCapture={() => setDrag(null)}
                onPointerDown={onPointerDown}
                onPointerLeave={() => setHover(null)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                ref={trackRef}
                role="slider"
                tabIndex={0}
            >
                <div className={styles.rail}>
                    <div className={styles.fill} style={{ width: `${pct}%` }} />
                </div>
                <div className={styles.thumb} style={{ left: `${pct}%` }} />
                <GroupSeekMarks duration={duration} songId={song?.id} />
                <NoteMarks duration={duration} songId={song?.id} />
                {hover && drag === null && duration > 0 && (
                    <div className={styles.tip} style={{ left: `${hover.x}px` }}>
                        {formatDuration(hover.t * 1000)}
                    </div>
                )}
            </div>
            <span className={styles.time}>{formatDuration(duration * 1000)}</span>
        </div>
    );
};
