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
import { Link } from 'react-router';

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
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';
import { useThrottledCallback } from '/@/shared/hooks/use-throttled-callback';
import { useThrottledValue } from '/@/shared/hooks/use-throttled-value';
import { LibraryItem } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerShuffle, PlayerStatus, PlayerType } from '/@/shared/types/types';

// The deck: Sail's player, a glass capsule floating at the bottom. What's playing on the left (the cover
// opens the Sour Stage), the transport in the middle, the everyday buttons on the right and everything
// else behind "more". The progress is the thin line along its bottom edge. The invisible helpers that
// used to live in the player bar (SourWatchers, listen along, the Hermes Music update) are mounted here,
// once.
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

    return (
        <>
            {/* outside the glass: its blur would pin the floating video and drawers to the deck */}
            <SourWatchers />
            <section
                aria-label="Player"
                className={clsx(styles.deck, PlaybackSelectors.mediaPlayer)}
                id="sail-deck"
            >
                <div className={styles.grid}>
                    <NowPlaying />
                    <Transport />
                    <div className={styles.right}>
                        <div className={styles.helpers}>
                            <HermesUpdateButton />
                            <ListenAlong />
                            <AlongHost />
                        </div>
                        {simple && show('request') && <RequestButton />}
                        {showFavorites && !podcast && !radio && <FavoriteButton />}
                        <LyricsButton />
                        <QueueButton />
                        {playbackType === PlayerType.DLNA ? <DlnaVolumeButton /> : <VolumeButton />}
                        {!simple && <More show={show} />}
                    </div>
                </div>
                {!radio && <Progress />}
            </section>
        </>
    );
};

// ---------- left: the cover, the title and the artist ----------
const NowPlaying = () => {
    const { t } = useTranslation();
    const song = usePlayerSong();
    const radio = useIsRadioActive();
    const { currentStationArt, metadata, stationName } = useRadioPlayer();
    const stageOpen = useStageOpen();

    const songMenu = (e: ReactMouseEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        if (!song || radio) return;
        ContextMenuController.call({ cmd: { items: [song], type: LibraryItem.SONG }, event: e });
    };

    if (radio) {
        return (
            <div className={styles.now} data-sail-now>
                <button
                    aria-label="Sour Stage"
                    className={styles.cover}
                    onClick={() => toggleStage(true)}
                    type="button"
                >
                    {currentStationArt?.imageId || currentStationArt?.imageUrl ? (
                        <ItemImage
                            className={styles.coverImage}
                            containerClassName={styles.coverImage}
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
                        <span className={styles.coverBlank}>
                            <Icon icon="radio" pixel="online" size={22} />
                        </span>
                    )}
                </button>
                <div className={styles.text}>
                    <span className={clsx(styles.title, PlaybackSelectors.songTitle)}>
                        {metadata?.title || stationName || t('page.sidebar.radio')}
                    </span>
                    <span className={clsx(styles.artist, PlaybackSelectors.songArtist)}>
                        {metadata?.artist || (metadata?.title ? stationName : 'Live radio')}
                    </span>
                </div>
            </div>
        );
    }

    return (
        <div className={styles.now} data-sail-now>
            <Tooltip label={stageOpen ? 'Close the Sour Stage' : 'Sour Stage'} openDelay={400}>
                <button
                    aria-label="Sour Stage"
                    className={styles.cover}
                    disabled={!song}
                    onClick={() => toggleStage()}
                    onContextMenu={songMenu}
                    type="button"
                >
                    {song ? (
                        <ItemImage
                            blurHash={song.blurHash}
                            className={clsx(styles.coverImage, PlaybackSelectors.playerCoverArt)}
                            containerClassName={styles.coverImage}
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
                        <span className={styles.coverBlank}>
                            <Icon icon="itemSong" pixel="note" size={22} />
                        </span>
                    )}
                </button>
            </Tooltip>
            <div className={styles.text}>
                <div className={styles.titleRow}>
                    {/* (0.15) the version you're hearing, when the song has others */}
                    {song && <VersionPill />}
                    {song ? (
                        <Link
                            className={clsx(styles.title, PlaybackSelectors.songTitle)}
                            onContextMenu={songMenu}
                            to={AppRoute.NOW_PLAYING}
                        >
                            {song.name}
                            {song.trackSubtitle && (
                                <span className={styles.subtitle}> ({song.trackSubtitle})</span>
                            )}
                        </Link>
                    ) : (
                        <span className={styles.title}>Nothing playing</span>
                    )}
                </div>
                <div className={clsx(styles.artist, PlaybackSelectors.songArtist)}>
                    {song ? (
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
                    ) : (
                        <span>Pick something to play</span>
                    )}
                </div>
            </div>
        </div>
    );
};

// ---------- middle: shuffle, previous, play, next, repeat ----------
const Transport = () => {
    const { t } = useTranslation();
    const song = usePlayerSong();
    const status = usePlayerStatus();
    const shuffle = usePlayerShuffle();
    const repeat = usePlayerRepeat();
    const { mediaNext, mediaPrevious, mediaTogglePlayPause, toggleRepeat, toggleShuffle } =
        usePlayer();
    const radio = useIsRadioActive();
    const radioPlaying = useIsPlayingRadio();
    const { currentStreamUrl } = useRadioPlayer();
    const { pause, play } = useRadioControls();

    const paused = radio ? !radioPlaying : status !== PlayerStatus.PLAYING;
    const togglePlay = () => {
        if (!radio) mediaTogglePlayPause();
        else if (radioPlaying) pause();
        else if (currentStreamUrl) play();
    };
    const shuffleOn = shuffle !== PlayerShuffle.NONE;
    const repeatOn = repeat !== PlayerRepeat.NONE;

    return (
        <div className={styles.transport}>
            <DeckButton
                active={shuffleOn}
                className={styles.minor}
                disabled={radio}
                label={shuffleOn ? t('player.shuffle') : t('player.shuffle', { context: 'off' })}
                onClick={toggleShuffle}
            >
                <Icon icon="mediaShuffle" size={16} />
            </DeckButton>
            <DeckButton
                className={styles.skip}
                disabled={radio}
                label={t('player.previous')}
                onClick={(e) => mediaPrevious(e.altKey)}
            >
                <Icon fill="inherit" icon="mediaPrevious" size={20} />
            </DeckButton>
            <Tooltip label={paused ? t('player.play') : t('player.pause')} openDelay={400}>
                <button
                    aria-label={paused ? t('player.play') : t('player.pause')}
                    className={clsx(
                        styles.play,
                        paused
                            ? PlaybackSelectors.playerStatePaused
                            : PlaybackSelectors.playerStatePlaying,
                    )}
                    disabled={radio ? !currentStreamUrl : !song}
                    onClick={togglePlay}
                    type="button"
                >
                    <Icon fill="inherit" icon={paused ? 'mediaPlay' : 'mediaPause'} size={22} />
                </button>
            </Tooltip>
            <DeckButton
                className={styles.skip}
                disabled={radio}
                label={t('player.next')}
                onClick={(e) => mediaNext(e.altKey)}
            >
                <Icon fill="inherit" icon="mediaNext" size={20} />
            </DeckButton>
            <DeckButton
                active={repeatOn}
                className={styles.minor}
                disabled={radio}
                label={
                    repeat === PlayerRepeat.NONE
                        ? t('player.repeat', { context: 'off' })
                        : repeat === PlayerRepeat.ALL
                          ? t('player.repeat', { context: 'all' })
                          : t('player.repeat', { context: 'one' })
                }
                onClick={toggleRepeat}
            >
                <Icon
                    icon={repeat === PlayerRepeat.ONE ? 'mediaRepeatOne' : 'mediaRepeat'}
                    size={16}
                />
            </DeckButton>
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
                ...devices.map((d) => ({ label: d.label || d.value, value: d.value })),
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
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    const showRatings = useShowRatings();
    const podcast = isPodcast(usePlayerSong());
    const rating = showRatings && !podcast;

    // a click outside closes it (not in its own pop-ups: sleep timer, tools, Auto DJ...)
    useEffect(() => {
        if (!open) return undefined;
        const onClick = (e: MouseEvent) => {
            const target = e.target as HTMLElement | null;
            if (!target?.isConnected || ref.current?.contains(target)) return;
            if (target.closest('[data-portal], [role="dialog"]')) return;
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
    }, [open]);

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
                <Tray rating={rating} show={show} />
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

const Tray = ({ rating, show }: { rating: boolean; show: (id: string) => boolean }) => {
    const visualizer = useSourStore((s) => s.look.barVisualizer);
    const tile = (label: string, node: ReactNode) => (
        <div
            className={styles.tile}
            key={label}
            onClick={(e) => {
                // the whole tile works, not only its button
                if ((e.target as HTMLElement).closest('button, a, input, [role="slider"]')) return;
                e.currentTarget.querySelector<HTMLButtonElement>('button')?.click();
            }}
        >
            <span className={styles.slot}>{node}</span>
            <span className={styles.tileLabel}>{label}</span>
        </div>
    );
    return (
        <div className={styles.tray} role="group">
            {visualizer && (
                <div className={styles.trayViz}>
                    <PlayerBarVisualizer />
                </div>
            )}
            <span className={styles.trayHeading}>Together</span>
            <div className={styles.tiles}>
                {show('group') && tile('Group Play', <GroupPlayButton />)}
                {show('request') && tile('Request', <RequestButton />)}
                {show('stage') && tile('Sour Stage', <SourStageButton />)}
                {show('video') && tile('Video', <MusicVideoButton />)}
                {show('people') && tile('People', <PeopleButton />)}
                {show('mini') && tile('Mini player', <MiniPlayerButton />)}
            </div>
            <span className={styles.trayHeading}>Playback</span>
            <div className={styles.tiles}>
                {tile('Sleep timer', <SleepTimerButton />)}
                {tile('Speed and sound', <PlayerConfig />)}
                {tile('Tools', <PlaybackTools />)}
                {tile('Auto DJ', <AutoDJButton />)}
                {tile('Cast', <DlnaCastButton />)}
                {show('studio') && tile('Sour Studio', <SourStudioButton />)}
                {tile('Feedback', <FeedbackButton />)}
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

// ---------- the progress line along the bottom edge ----------
const SEEK_RESOLVE_MS = 1000;

const Progress = () => {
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
    const tip = drag !== null ? { t: drag, x: (drag / (duration || 1)) * 100 } : null;

    return (
        <div
            className={clsx(styles.progress, (hover || drag !== null) && styles.live)}
            data-sail-progress
        >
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
            </div>
            {(tip || hover) && duration > 0 && (
                <div
                    className={styles.tip}
                    style={tip ? { left: `${tip.x}%` } : { left: `${hover ? hover.x : 0}px` }}
                >
                    {formatDuration((tip ? tip.t : (hover?.t ?? 0)) * 1000)}
                    <span className={styles.tipTotal}> / {formatDuration(duration * 1000)}</span>
                </div>
            )}
        </div>
    );
};
