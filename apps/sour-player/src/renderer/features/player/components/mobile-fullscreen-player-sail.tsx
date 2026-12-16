import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import {
    type CSSProperties,
    type MouseEvent as ReactMouseEvent,
    type TouchEvent as ReactTouchEvent,
    useEffect,
    useRef,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useLocation, useNavigate } from 'react-router';

import styles from './mobile-fullscreen-player-sail.module.css';

import { ItemImage, useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import {
    JOINED_ARTISTS_MUTED_PROPS,
    JoinedArtists,
} from '/@/renderer/features/albums/components/joined-artists';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import { PlayQueue } from '/@/renderer/features/now-playing/components/play-queue';
import { MoreSheet } from '/@/renderer/features/player/components/mobile-fullscreen-player-sail-more';
import {
    Bubble,
    CoverGlow,
    HeartBubble,
    Seek,
} from '/@/renderer/features/player/components/mobile-fullscreen-player-sail-parts';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    useIsPlayingRadio,
    useIsRadioActive,
    useRadioControls,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { openProfile } from '/@/renderer/features/sour/components/people';
import { ProfileAvatar } from '/@/renderer/features/sour/components/profile-bits';
import { onTop } from '/@/renderer/features/sour/mobile/on-top';
import { setNowPlaying, usePhoneShell } from '/@/renderer/features/sour/mobile/phone-store';
import { isPodcast } from '/@/renderer/features/sour/podcasts/podcast-id';
import { useStagePeople } from '/@/renderer/features/sour/stage/stage-dock';
import { setStageMode } from '/@/renderer/features/sour/stage/stage-look';
import { useCalm } from '/@/renderer/features/sour/stage/stage-modes';
import { toggleStage, useStage } from '/@/renderer/features/sour/stage/stage-store';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { getReason } from '/@/renderer/features/sour/utils/reasons';
import { VersionPill } from '/@/renderer/features/sour/versions/version-picker';
import { useFastAverageColor } from '/@/renderer/hooks';
import { SailDisc } from '/@/renderer/layouts/mobile-layout/sail-disc';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useGeneralSettings,
    usePlayerRepeat,
    usePlayerShuffle,
    usePlayerSong,
    usePlayerStatus,
    useShowFavorites,
} from '/@/renderer/store';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { Icon } from '/@/shared/components/icon/icon';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey, PlayerRepeat, PlayerShuffle, PlayerStatus } from '/@/shared/types/types';

// (0.17) Sail's Now Playing on phones. Nothing like Feishin's: the cover big (or the record, with Sour Studio's
// "Spinning vinyl"), the cover's colours blurred behind everything, the version, the names, the seek line, a big
// round play button between previous and next, then a row of bubbles: heart, lyrics (the Sour Stage's), the
// queue and "more" (a sheet: Group Play, Sour Stage, shuffle, repeat, sleep timer, speed, volume...).
// - open: tap the mini player or swipe it up (setNowPlaying in phone-store.ts); close: swipe down, the grabber,
//   the arrow, Back (phone-shell.tsx) or Escape. Opening another page from inside closes it too.
// - on the cover: swipe left or right for the next or previous song, up for the queue.
// The Sour Stage opens over it (lyrics, video, scenes) and closing the Stage comes back here.

export const MobileFullscreenPlayerSail = () => {
    const open = usePhoneShell((s) => s.nowPlaying);
    const song = usePlayerSong();
    const radio = useIsRadioActive();
    const calm = useCalm();
    const { pathname } = useLocation();
    const lastPath = useRef(pathname);

    // a link inside (an artist, "Go to album" in the song's menu) went to another page: show it
    useEffect(() => {
        if (lastPath.current === pathname) return;
        lastPath.current = pathname;
        setNowPlaying(false);
    }, [pathname]);

    // nothing left to play: nothing to show
    const empty = !song && !radio;
    useEffect(() => {
        if (empty) setNowPlaying(false);
    }, [empty]);

    return (
        <AnimatePresence>
            {open && !empty && <NowPlaying calm={calm} key="sail-now-playing" />}
        </AnimatePresence>
    );
};

const close = () => setNowPlaying(false);

interface Drag {
    art: boolean;
    dy: number;
    mode: 'down' | 'none' | 'side' | 'up';
    t: number;
    x: number;
    y: number;
}

const NowPlaying = ({ calm }: { calm: boolean }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const song = usePlayerSong();
    const radio = useIsRadioActive();
    const { currentStationArt, stationName } = useRadioPlayer();
    const podcast = isPodcast(song);
    const simple = useSourStore((s) => !!s.look.simple);
    const vinyl = useSourStore((s) => !!s.look.stageVinyl);
    const { mediaNext, mediaPrevious } = usePlayer();
    const [view, setView] = useState<'cover' | 'queue'>('cover');
    const [more, setMore] = useState(false);
    const sheet = useRef<HTMLDivElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    const drag = useRef<Drag | null>(null);

    const cover = useItemImageUrl({
        id: (radio ? currentStationArt?.imageId : song?.imageId) || undefined,
        imageUrl: radio ? currentStationArt?.imageUrl : undefined,
        itemType: radio ? LibraryItem.RADIO_STATION : LibraryItem.SONG,
        type: 'fullScreenPlayer',
    });
    // (0.17.3) the colour comes from the small cover: the full-size one (often the original file) was decoded
    // on the main thread at every song change, and the colour is taken from 100 px anyway
    const smallCover = useItemImageUrl({
        id: (radio ? currentStationArt?.imageId : song?.imageId) || undefined,
        imageUrl: radio ? currentStationArt?.imageUrl : undefined,
        itemType: radio ? LibraryItem.RADIO_STATION : LibraryItem.SONG,
        type: 'table',
    });
    const { background } = useFastAverageColor({
        algorithm: 'dominant',
        src: smallCover || null,
        srcLoaded: true,
    });

    // the close button gets the focus (screen readers land in Now Playing)
    useEffect(() => {
        closeButton.current?.focus({ preventScroll: true });
    }, []);

    // Escape closes it - unless it belongs to something on top (the "more" sheet, a menu, the Sour Stage)
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || onTop() || useStage.getState().open) return;
            close();
        };
        // capture: decided before the thing on top has a chance to close itself
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, []);

    const songMenu = (e: ReactMouseEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        if (!song || radio) return;
        ContextMenuController.call({ cmd: { items: [song], type: LibraryItem.SONG }, event: e });
    };

    // ---------- gestures: down closes it (the sheet follows the finger); on the cover, sideways skips and up
    // shows the queue ----------
    const onTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
        const target = e.target as HTMLElement;
        // (touches in the "more" sheet bubble up here through React: they aren't ours)
        if (
            e.touches.length !== 1 ||
            !e.currentTarget.contains(target) ||
            target.closest('[data-np-noswipe]')
        ) {
            drag.current = null;
            return;
        }
        const p = e.touches[0];
        drag.current = {
            art: !!target.closest('[data-np-art]'),
            dy: 0,
            mode: 'none',
            t: Date.now(),
            x: p.clientX,
            y: p.clientY,
        };
    };
    const onTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
        const d = drag.current;
        const el = sheet.current;
        if (!d || !el) return;
        const p = e.touches[0];
        const dx = p.clientX - d.x;
        const dy = p.clientY - d.y;
        if (d.mode === 'none') {
            if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
            if (dy > 0 && dy > Math.abs(dx) && (body.current?.scrollTop ?? 0) <= 0) d.mode = 'down';
            else d.mode = Math.abs(dx) > Math.abs(dy) ? 'side' : 'up';
        }
        if (d.mode !== 'down' || calm) return;
        d.dy = Math.max(0, dy);
        el.style.transition = 'none';
        el.style.transform = `translateY(${d.dy}px)`;
    };
    const onTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
        const d = drag.current;
        drag.current = null;
        const el = sheet.current;
        if (!d || !el) return;
        const p = e.changedTouches[0];
        const dx = p.clientX - d.x;
        const dy = p.clientY - d.y;
        const ms = Math.max(1, Date.now() - d.t);
        if (d.mode === 'down') {
            if (dy > 120 || (dy > 40 && dy / ms > 0.6)) {
                close();
                return;
            }
            el.style.transition = 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)';
            el.style.transform = '';
            return;
        }
        if (!d.art || ms > 700 || radio) return;
        if (d.mode === 'side' && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            navigator.vibrate?.(8);
            if (dx < 0) mediaNext(false);
            else mediaPrevious(false);
        } else if (d.mode === 'up' && dy < -60) setView('queue');
    };
    const onTouchCancel = () => {
        drag.current = null;
        const el = sheet.current;
        if (!el) return;
        el.style.transition = 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)';
        el.style.transform = '';
    };

    const motionProps = calm
        ? { animate: { opacity: 1 }, exit: { opacity: 0 }, initial: { opacity: 0 } }
        : { animate: { y: 0 }, exit: { y: '100%' }, initial: { y: '100%' } };

    return (
        <motion.div
            aria-label="Now Playing"
            aria-modal="true"
            className={clsx(styles.root, PlaybackSelectors.mediaPlayer)}
            role="dialog"
            transition={{ duration: calm ? 0.16 : 0.34, ease: [0.2, 0.8, 0.2, 1] }}
            {...motionProps}
        >
            <div
                className={styles.sheet}
                data-view={view}
                onTouchCancel={onTouchCancel}
                onTouchEnd={onTouchEnd}
                onTouchMove={onTouchMove}
                onTouchStart={onTouchStart}
                ref={sheet}
                style={{ '--np-color': background || 'rgb(60, 50, 30)' } as CSSProperties}
            >
                <div aria-hidden className={styles.backdrop}>
                    <CoverGlow src={cover} />
                    <div className={styles.shade} />
                </div>

                <button
                    aria-label="Close Now Playing"
                    className={styles.grabber}
                    onClick={close}
                    tabIndex={-1}
                    type="button"
                >
                    <span />
                </button>

                <header className={styles.top}>
                    <Bubble
                        icon="arrowDownS"
                        label="Close Now Playing"
                        onClick={close}
                        ref={closeButton}
                        size="small"
                    />
                    <div className={styles.from}>
                        <span className={styles.fromLabel}>
                            {view === 'queue'
                                ? 'Up next'
                                : radio
                                  ? 'Live radio'
                                  : podcast
                                    ? 'Podcast'
                                    : 'Now playing'}
                        </span>
                        {radio ? (
                            <span className={styles.fromName}>{stationName || 'Radio'}</span>
                        ) : song?.album ? (
                            song.albumId && !podcast ? (
                                <button
                                    className={styles.fromName}
                                    onClick={() =>
                                        navigate(
                                            generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                                                albumId: song.albumId,
                                            }),
                                        )
                                    }
                                    type="button"
                                >
                                    {song.album}
                                </button>
                            ) : (
                                <span className={styles.fromName}>{song.album}</span>
                            )
                        ) : null}
                    </div>
                    <Bubble
                        disabled={!song || radio}
                        icon="ellipsisHorizontal"
                        label="The song's menu"
                        onClick={songMenu}
                        size="small"
                    />
                </header>

                <div className={styles.body} ref={body}>
                    {view === 'cover' ? (
                        <>
                            <div className={styles.artBox} data-np-art="">
                                <div className={styles.art}>
                                    {vinyl ? <SailDisc variant="label" /> : <Cover radio={radio} />}
                                </div>
                            </div>
                            <Titles onMenu={songMenu} />
                        </>
                    ) : (
                        <QueueView onBack={() => setView('cover')} />
                    )}

                    <div className={styles.controls}>
                        {radio ? <LiveLine /> : <Seek />}
                        <Transport podcast={podcast} radio={radio} />
                        <div className={styles.bubbles}>
                            {!radio && !podcast && <HeartSlot />}
                            {!radio && (
                                <Bubble
                                    icon="microphone"
                                    label={`${t('player.lyrics')} (Sour Stage)`}
                                    onClick={() => {
                                        setStageMode('lyrics');
                                        toggleStage(true);
                                    }}
                                    pixel="lyrics"
                                />
                            )}
                            {!radio && (
                                <Bubble
                                    icon="queue"
                                    label={view === 'queue' ? 'Back to the cover' : 'Queue'}
                                    on={view === 'queue'}
                                    onClick={() => setView(view === 'queue' ? 'cover' : 'queue')}
                                />
                            )}
                            {!radio && <ModeBubbles />}
                            <Bubble
                                icon="ellipsisHorizontal"
                                label={
                                    simple
                                        ? 'More: Group Play, Sour Stage, sleep timer...'
                                        : 'More: Group Play, Sour Stage, sleep timer, speed...'
                                }
                                on={more}
                                onClick={() => setMore(true)}
                            />
                        </div>
                        {!radio && view === 'cover' && <Footer onQueue={() => setView('queue')} />}
                    </div>
                </div>
            </div>
            <MoreSheet onClose={() => setMore(false)} opened={more} simple={simple} />
        </motion.div>
    );
};

// ---------- the cover (a square with soft corners), or the station's picture ----------
const Cover = ({ radio }: { radio: boolean }) => {
    const song = usePlayerSong();
    const { currentStationArt } = useRadioPlayer();
    const playing = usePlayerStatus() === PlayerStatus.PLAYING;
    if (radio) {
        return currentStationArt?.imageId || currentStationArt?.imageUrl ? (
            <ItemImage
                className={styles.coverImage}
                containerClassName={styles.cover}
                enableDebounce={false}
                enableViewport={false}
                id={currentStationArt?.imageId ?? undefined}
                itemType={LibraryItem.RADIO_STATION}
                serverId={currentStationArt?.serverId}
                src={currentStationArt?.imageUrl ?? ''}
                thumbHash={currentStationArt?.thumbHash ?? null}
                type="fullScreenPlayer"
            />
        ) : (
            <span className={clsx(styles.cover, styles.coverBlank)}>
                <Icon icon="radio" size={56} />
            </span>
        );
    }
    if (!song) {
        return (
            <span className={clsx(styles.cover, styles.coverBlank)}>
                <Icon icon="itemSong" size={56} />
            </span>
        );
    }
    return (
        <ItemImage
            blurHash={song.blurHash}
            className={clsx(styles.coverImage, PlaybackSelectors.playerCoverArt)}
            containerClassName={clsx(styles.cover, !playing && styles.coverPaused)}
            enableDebounce={false}
            enableViewport={false}
            explicitStatus={song.explicitStatus}
            fetchPriority="high"
            id={song.imageId}
            itemType={LibraryItem.SONG}
            serverId={song._serverId}
            thumbHash={song.thumbHash}
            type="fullScreenPlayer"
        />
    );
};

// why the song is playing ("From Jay's radio", "Added by Mia in Friday night")
const useWhy = () => {
    const song = usePlayerSong();
    const group = useGroupPlayStore((s) => s.state);
    const groupSong = group && !group.ended ? group.queue[group.index] : undefined;
    const addedBy = groupSong && groupSong.id === song?.id ? groupSong.by : null;
    return getReason(song?.id) ?? (addedBy ? `Added by ${addedBy} in ${group?.name}` : null);
};

// ---------- the version, the song's name and the artist ----------
const Titles = ({ onMenu }: { onMenu: (e: ReactMouseEvent<HTMLElement>) => void }) => {
    const song = usePlayerSong();
    const radio = useIsRadioActive();
    const { metadata, stationName } = useRadioPlayer();
    const why = useWhy();
    if (radio) {
        return (
            <div className={styles.titles}>
                <h2 className={clsx(styles.title, PlaybackSelectors.songTitle)}>
                    {metadata?.title || stationName || 'Radio'}
                </h2>
                <div className={clsx(styles.artist, PlaybackSelectors.songArtist)}>
                    {metadata?.artist || (metadata?.title ? stationName : 'Live radio')}
                </div>
            </div>
        );
    }
    return (
        <div className={styles.titles} onContextMenu={onMenu}>
            {/* (0.15) the version you're hearing, when the song has others (a tap switches) */}
            <VersionPill className={styles.version} />
            <h2 className={clsx(styles.title, PlaybackSelectors.songTitle)}>
                {song?.name ?? 'Nothing playing'}
                {song?.trackSubtitle && (
                    <span className={styles.subtitle}> ({song.trackSubtitle})</span>
                )}
            </h2>
            {song && (
                <div className={clsx(styles.artist, PlaybackSelectors.songArtist)}>
                    <JoinedArtists
                        artistName={song.artistName || ''}
                        artists={song.artists || []}
                        linkProps={{ ...JOINED_ARTISTS_MUTED_PROPS.linkProps, size: 'md' }}
                        rootTextProps={{
                            ...JOINED_ARTISTS_MUTED_PROPS.rootTextProps,
                            className: styles.artistText,
                            size: 'md',
                        }}
                    />
                </div>
            )}
            {why && <div className={styles.why}>{why}</div>}
        </div>
    );
};

// radio: no end to seek to
const LiveLine = () => (
    <div className={styles.live}>
        <span className={styles.liveTag}>LIVE</span>
        <span>Playing live</span>
    </div>
);

// ---------- previous, play / pause (big, round, the accent), next; podcasts also jump back and ahead ----------
const Transport = ({ podcast, radio }: { podcast: boolean; radio: boolean }) => {
    const { t } = useTranslation();
    const song = usePlayerSong();
    const status = usePlayerStatus();
    const { mediaNext, mediaPrevious, mediaSkipBackward, mediaSkipForward, mediaTogglePlayPause } =
        usePlayer();
    const radioPlaying = useIsPlayingRadio();
    const { currentStreamUrl } = useRadioPlayer();
    const { pause, play } = useRadioControls();
    const { skipButtons } = useGeneralSettings();
    // jumping back and ahead: always for podcasts, and for songs when it's switched on (Settings > Player)
    const jumps = !radio && (podcast || skipButtons.enabled);
    const paused = radio ? !radioPlaying : status !== PlayerStatus.PLAYING;
    const toggle = () => {
        if (!radio) mediaTogglePlayPause();
        else if (radioPlaying) pause();
        else if (currentStreamUrl) play();
    };
    return (
        <div className={styles.transport}>
            {jumps && (
                <button
                    aria-label={`Back ${skipButtons.skipBackwardSeconds} seconds`}
                    className={styles.jump}
                    onClick={mediaSkipBackward}
                    type="button"
                >
                    <Icon fill="inherit" icon="mediaStepBackward" size={20} />
                </button>
            )}
            {!radio && (
                <button
                    aria-label={t('player.previous')}
                    className={styles.skip}
                    onClick={() => mediaPrevious(false)}
                    type="button"
                >
                    <Icon fill="inherit" icon="mediaPrevious" size={28} />
                </button>
            )}
            <button
                aria-label={paused ? t('player.play') : t('player.pause')}
                className={clsx(
                    styles.play,
                    paused
                        ? PlaybackSelectors.playerStatePaused
                        : PlaybackSelectors.playerStatePlaying,
                )}
                disabled={radio ? !currentStreamUrl : !song}
                onClick={toggle}
                type="button"
            >
                <Icon fill="inherit" icon={paused ? 'mediaPlay' : 'mediaPause'} size={32} />
            </button>
            {!radio && (
                <button
                    aria-label={t('player.next')}
                    className={styles.skip}
                    onClick={() => mediaNext(false)}
                    type="button"
                >
                    <Icon fill="inherit" icon="mediaNext" size={28} />
                </button>
            )}
            {jumps && (
                <button
                    aria-label={`Ahead ${skipButtons.skipForwardSeconds} seconds`}
                    className={styles.jump}
                    onClick={mediaSkipForward}
                    type="button"
                >
                    <Icon fill="inherit" icon="mediaStepForward" size={20} />
                </button>
            )}
        </div>
    );
};

// the heart, when favourites show (Settings > Player)
const HeartSlot = () => {
    const showFavorites = useShowFavorites();
    return showFavorites ? <HeartBubble /> : null;
};

// shuffle and repeat live in "more"; while one is on it shows here too (a tap turns it off)
const ModeBubbles = () => {
    const shuffle = usePlayerShuffle();
    const repeat = usePlayerRepeat();
    const { setRepeat, toggleShuffle } = usePlayer();
    return (
        <>
            {shuffle !== PlayerShuffle.NONE && (
                <Bubble
                    icon="mediaShuffle"
                    label="Shuffle is on (tap to turn it off)"
                    on
                    onClick={toggleShuffle}
                />
            )}
            {repeat !== PlayerRepeat.NONE && (
                <Bubble
                    icon={repeat === PlayerRepeat.ONE ? 'mediaRepeatOne' : 'mediaRepeat'}
                    label={`${repeat === PlayerRepeat.ONE ? 'Repeating this song' : 'Repeating the queue'} (tap to stop)`}
                    on
                    onClick={() => setRepeat(PlayerRepeat.NONE)}
                />
            )}
        </>
    );
};

// ---------- under the bubbles: what's next, and friends on the same song ----------
const Footer = ({ onQueue }: { onQueue: () => void }) => {
    const next = usePlayerStoreBase((s) => s.getPlayerData().nextSong?.name);
    const { sameSong } = useStagePeople();
    if (!next && !sameSong.length) return null;
    return (
        <div className={styles.footer}>
            {next ? (
                <button className={styles.next} onClick={onQueue} type="button">
                    <span className={styles.nextLabel}>Next</span>
                    <span className={styles.nextName}>{next}</span>
                </button>
            ) : (
                <span />
            )}
            {sameSong.length > 0 && (
                <span aria-label="Friends playing this too" className={styles.friends}>
                    {sameSong.slice(0, 4).map((p) => (
                        <button
                            aria-label={`${p.name} is playing this too`}
                            className={styles.friend}
                            key={p.id}
                            onClick={() => openProfile(p)}
                            type="button"
                        >
                            <ProfileAvatar profile={p} size={26} />
                        </button>
                    ))}
                </span>
            )}
        </div>
    );
};

// ---------- the queue, in place of the cover (the buttons stay under it) ----------
const QueueView = ({ onBack }: { onBack: () => void }) => {
    const left = usePlayerStoreBase((s) => {
        const { index, queueLength } = s.getPlayerData();
        return Math.max(0, queueLength - index - 1);
    });
    return (
        <div className={styles.queue}>
            <div className={styles.queueHead}>
                <div>
                    <div className={styles.queueTitle}>Queue</div>
                    <div className={styles.queueSub}>
                        {left
                            ? `${left} ${left === 1 ? 'song' : 'songs'} up next`
                            : 'This is the last song'}
                    </div>
                </div>
                <Bubble icon="x" label="Back to the cover" onClick={onBack} size="small" />
            </div>
            {/* the list scrolls by itself: a swipe in it never closes Now Playing */}
            <div className={styles.queueList} data-np-noswipe="">
                <PlayQueue listKey={ItemListKey.FULL_SCREEN} searchTerm={undefined} />
            </div>
        </div>
    );
};
