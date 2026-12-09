import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { generatePath, useNavigate } from 'react-router';

import styles from './box.module.css';

import {
    type BotState,
    hasCovers,
    type SourBox,
    time,
    UPDATE_HERMES,
} from '/@/renderer/features/sour/sour-box/box-api';
import { BoxArt, useBoxArtUrl } from '/@/renderer/features/sour/sour-box/box-art';
import { ChannelPicker, VolumeRow } from '/@/renderer/features/sour/sour-box/box-settings';
import { AppRoute } from '/@/renderer/router/routes';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';
import { Popover } from '/@/shared/components/popover/popover';
import { Slider } from '/@/shared/components/slider/slider';

interface Props {
    box: SourBox;
    s: BotState;
}

// the song's position, moving between Hermes Music's updates
const useLivePosition = (s: BotState) => {
    const { paused, position } = s.music;
    // seconds since Hermes Music last said where the song was
    const [extra, setExtra] = useState({ from: position, secs: 0 });
    useEffect(() => {
        if (paused) return undefined;
        const at = Date.now();
        const t = window.setInterval(
            () => setExtra({ from: position, secs: (Date.now() - at) / 1000 }),
            250,
        );
        return () => window.clearInterval(t);
    }, [position, paused]);
    return paused || extra.from !== position ? position : position + extra.secs;
};

// The top of the Sour Box page: what plays in the call, big - its cover, title, artist and album, where it
// is, and play/pause, previous and next. Not in a call yet: the voice channels to join instead.
export const BoxHero = ({ box, s }: Props) => {
    const navigate = useNavigate();
    const m = s.music;
    const cur = m.current;
    const live = useLivePosition(s);
    const [drag, setDrag] = useState<null | number>(null);
    const backdrop = useBoxArtUrl(cur);
    if (!s.voice) {
        return (
            <section className={styles.join}>
                <div className={styles.joinHead}>
                    <Icon icon="volumeMax" size="xl" />
                    <div>
                        <h2 className={styles.sectionTitle}>Sour Box isn&apos;t in a call</h2>
                        <span className={styles.sub}>
                            Pick a voice channel: then play music, ambience and sound effects in it.
                        </span>
                    </div>
                </div>
                <ChannelPicker box={box} s={s} />
            </section>
        );
    }
    const dur = cur?.duration || 0;
    const pos = drag ?? Math.min(live, dur || live);
    const nextLoop = m.loop === 'off' ? 'all' : m.loop === 'all' ? 'one' : 'off';
    const album = cur?.album || '';
    return (
        <>
            <section className={styles.hero}>
                {backdrop && (
                    <div
                        aria-hidden
                        className={styles.heroGlow}
                        style={{ backgroundImage: `url("${backdrop}")` }}
                    />
                )}
                <BoxArt
                    className={styles.heroArt}
                    icon={cur?.src === 'dnd' ? 'swords' : 'disc'}
                    item={cur}
                />
                <div className={styles.heroBody}>
                    <span className={styles.eyebrow}>
                        {!cur
                            ? m.queue.length
                                ? 'Stopped'
                                : 'Nothing playing'
                            : `${m.paused ? 'Paused' : 'Now playing'}${cur.src === 'dnd' ? ' · D&D library' : ''}`}
                    </span>
                    <h2 className={styles.heroTitle}>
                        {cur ? cur.title : 'Pick songs from Music below'}
                    </h2>
                    {cur && (
                        <div className={styles.heroArtist}>
                            {cur.artist && <span>{cur.artist}</span>}
                            {cur.artist && album && <span aria-hidden> · </span>}
                            {album &&
                                (cur.albumId ? (
                                    <button
                                        className={styles.albumLink}
                                        onClick={() =>
                                            navigate(
                                                generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                                                    albumId: cur.albumId as string,
                                                }),
                                            )
                                        }
                                        title="Open the album"
                                        type="button"
                                    >
                                        {album}
                                    </button>
                                ) : (
                                    <span className={styles.albumName}>{album}</span>
                                ))}
                        </div>
                    )}
                    {cur && (
                        <div className={styles.seek}>
                            <span>{time(pos)}</span>
                            <Slider
                                className={styles.grow}
                                label={(v) => time(v)}
                                max={Math.max(1, dur)}
                                min={0}
                                onChange={setDrag}
                                onChangeEnd={(v) => {
                                    setDrag(null);
                                    box.act('seek', { args: { seconds: v } });
                                }}
                                size="sm"
                                step={1}
                                value={pos}
                            />
                            <span>{time(dur)}</span>
                        </div>
                    )}
                    <div className={styles.transport}>
                        <button
                            aria-label="Previous"
                            className={styles.round}
                            disabled={!m.queue.length}
                            onClick={() => box.act('previous')}
                            title="Previous"
                            type="button"
                        >
                            <Icon icon="mediaPrevious" size="lg" />
                        </button>
                        <button
                            aria-label={m.paused ? 'Play' : 'Pause'}
                            className={styles.play}
                            disabled={!m.queue.length}
                            onClick={() => box.act(m.paused ? 'resume' : 'pause')}
                            title={m.paused ? 'Play' : 'Pause'}
                            type="button"
                        >
                            <Icon icon={m.paused ? 'mediaPlay' : 'mediaPause'} size="xl" />
                        </button>
                        <button
                            aria-label="Next"
                            className={styles.round}
                            disabled={!m.queue.length}
                            onClick={() => box.act('skip')}
                            title="Next"
                            type="button"
                        >
                            <Icon icon="mediaNext" size="lg" />
                        </button>
                        <Popover position="top" width={260} withArrow>
                            <Popover.Target>
                                <button
                                    aria-label="Volume"
                                    className={styles.round}
                                    title="Volume"
                                    type="button"
                                >
                                    <Icon icon="volumeNormal" size="lg" />
                                </button>
                            </Popover.Target>
                            <Popover.Dropdown>
                                <div className={styles.popStack}>
                                    <VolumeRow
                                        box={box}
                                        label="Everything"
                                        layer="master"
                                        value={s.volumes.master}
                                    />
                                    <VolumeRow
                                        box={box}
                                        label="Music"
                                        layer="music"
                                        value={s.volumes.music}
                                    />
                                </div>
                            </Popover.Dropdown>
                        </Popover>
                        <DropdownMenu position="top-end">
                            <DropdownMenu.Target>
                                <button
                                    aria-label="Shuffle and repeat"
                                    className={clsx(
                                        styles.round,
                                        (m.shuffle || m.loop !== 'off') && styles.roundOn,
                                    )}
                                    title="Shuffle and repeat"
                                    type="button"
                                >
                                    <Icon
                                        icon={
                                            m.loop === 'one'
                                                ? 'mediaRepeatOne'
                                                : m.shuffle
                                                  ? 'mediaShuffle'
                                                  : 'mediaRepeat'
                                        }
                                        size="lg"
                                    />
                                </button>
                            </DropdownMenu.Target>
                            <DropdownMenu.Dropdown>
                                <DropdownMenu.Item
                                    leftSection={<Icon icon="mediaShuffle" />}
                                    onClick={() => box.act('shuffle', { args: { on: !m.shuffle } })}
                                >
                                    {m.shuffle ? 'Shuffle: on' : 'Shuffle: off'}
                                </DropdownMenu.Item>
                                <DropdownMenu.Item
                                    leftSection={
                                        <Icon
                                            icon={
                                                m.loop === 'one' ? 'mediaRepeatOne' : 'mediaRepeat'
                                            }
                                        />
                                    }
                                    onClick={() => box.act('loop', { args: { mode: nextLoop } })}
                                >
                                    {`Repeat: ${m.loop === 'off' ? 'off' : m.loop === 'all' ? 'the queue' : 'this song'}`}
                                </DropdownMenu.Item>
                            </DropdownMenu.Dropdown>
                        </DropdownMenu>
                    </div>
                </div>
            </section>
            {cur && !hasCovers(s) && (
                <span className={styles.note}>
                    {`Update Hermes Music to see album names and covers here (${UPDATE_HERMES}).`}
                </span>
            )}
        </>
    );
};
