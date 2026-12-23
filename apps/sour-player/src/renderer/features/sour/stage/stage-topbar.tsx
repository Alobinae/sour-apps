import clsx from 'clsx';
import {
    type ComponentPropsWithoutRef,
    type CSSProperties,
    forwardRef,
    type ReactNode,
} from 'react';

import bar from './stage-bar.module.css';

import { SleepTimerButton } from '/@/renderer/features/player/components/sleep-timer-button';
import {
    type Ambience,
    AMBIENCES,
    unlockAmbience,
    useAmbience,
} from '/@/renderer/features/sour/stage/ambience';
import {
    clearLoop,
    setLoopPoint,
    setSpeedPreset,
    SPEEDS,
    useLoop,
} from '/@/renderer/features/sour/stage/loop';
import { type ReverbKind, REVERBS, useReverb } from '/@/renderer/features/sour/stage/reverb';
import { SCENES } from '/@/renderer/features/sour/stage/scenes';
import { fmt, useStageVisualizer } from '/@/renderer/features/sour/stage/stage-dock';
import {
    setStageMode,
    STAGE_MODES,
    type StageMode,
    useSoulPlay,
    useStageLook,
} from '/@/renderer/features/sour/stage/stage-look';
import { toggleStage } from '/@/renderer/features/sour/stage/stage-store';
import { type SourLook, useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { usePlaybackType } from '/@/renderer/store';
import { usePlayerSpeed } from '/@/renderer/store/player.store';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { Popover } from '/@/shared/components/popover/popover';
import { PlayerType } from '/@/shared/types/types';

// The Stage's top bar: Lyrics | Video | Cover in the middle, the Look and Sound sheets and Close on the right.
// It's part of the window's drag area on computers (the buttons aren't).

const LYRIC_STYLES: { id: SourLook['lyricStyle']; label: string }[] = [
    { id: 'centered', label: 'Centred' },
    { id: 'huge', label: 'One big line' },
    { id: 'karaoke', label: 'Karaoke' },
];

type RoundButtonProps = ComponentPropsWithoutRef<'button'> & {
    icon: keyof typeof AppIcon;
    label: string;
    on?: boolean;
};

// a round glass button (forwardRef: the sheets anchor to it)
export const RoundButton = forwardRef<HTMLButtonElement, RoundButtonProps>(
    ({ className, icon, label, on, ...props }, ref) => (
        <button
            aria-label={label}
            className={clsx(bar.round, className)}
            data-on={on ? 'true' : undefined}
            ref={ref}
            title={label}
            type="button"
            {...props}
        >
            <Icon icon={icon} size="lg" />
        </button>
    ),
);

// a row of choices, one of them picked
const Chips = <T extends string>({
    disabled,
    label,
    onChange,
    options,
    scroll,
    value,
}: {
    disabled?: boolean;
    label: string;
    onChange: (value: T) => void;
    options: { id: T; label: string }[];
    scroll?: boolean;
    value: T;
}) => (
    <div aria-label={label} className={clsx(bar.chips, { [bar.chipsScroll]: scroll })} role="group">
        {options.map((o) => (
            <button
                aria-pressed={o.id === value}
                className={bar.chip}
                disabled={disabled}
                key={o.id}
                onClick={() => onChange(o.id)}
                type="button"
            >
                {o.label}
            </button>
        ))}
    </div>
);

// an on/off chip
const Toggle = ({
    disabled,
    label,
    on,
    onChange,
}: {
    disabled?: boolean;
    label: string;
    on: boolean;
    onChange: (on: boolean) => void;
}) => (
    <button
        aria-pressed={on}
        className={clsx(bar.chip, bar.toggle)}
        disabled={disabled}
        onClick={() => onChange(!on)}
        type="button"
    >
        <span aria-hidden className={bar.dot} />
        {label}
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
    <section className={bar.section}>
        <h3 className={bar.sectionTitle}>{title}</h3>
        {children}
        {note && <p className={bar.note}>{note}</p>}
    </section>
);

// ---------- Look: scene, visualizer, lyrics, vinyl, the video behind ----------
const LookSheet = ({ hasVideo }: { hasVideo: boolean }) => {
    const scene = useSourStore((s) => s.look.stageScene);
    const lyricStyle = useSourStore((s) => s.look.lyricStyle);
    const lyricScale = useSourStore((s) => s.look.lyricScale ?? 1);
    const vinyl = useSourStore((s) => s.look.stageVinyl);
    const setLook = useSourStore((s) => s.setLook);
    const { choices, style } = useStageVisualizer();
    const behind = useStageLook((s) => s.behind);
    const blur = useStageLook((s) => s.blur);
    return (
        <>
            <Section title="Scene">
                <Chips
                    label="Scene"
                    onChange={(v) => setLook({ stageScene: v })}
                    options={SCENES}
                    value={scene}
                />
            </Section>
            <Section title="Visualizer">
                <Chips
                    label="Visualizer"
                    onChange={(v) => setLook({ visualizer: v })}
                    options={choices}
                    scroll
                    value={style}
                />
            </Section>
            <Section title="Lyrics">
                <Chips
                    label="Lyrics style"
                    onChange={(v) => setLook({ lyricStyle: v })}
                    options={LYRIC_STYLES}
                    value={lyricStyle}
                />
                <div aria-label="Lyrics size" className={bar.stepper} role="group">
                    <button
                        aria-label="Smaller lyrics"
                        className={bar.chip}
                        disabled={lyricScale <= 0.7}
                        onClick={() =>
                            setLook({ lyricScale: Math.max(0.7, +(lyricScale - 0.1).toFixed(1)) })
                        }
                        type="button"
                    >
                        A-
                    </button>
                    <span>{Math.round(lyricScale * 100)}%</span>
                    <button
                        aria-label="Bigger lyrics"
                        className={bar.chip}
                        disabled={lyricScale >= 1.8}
                        onClick={() =>
                            setLook({ lyricScale: Math.min(1.8, +(lyricScale + 0.1).toFixed(1)) })
                        }
                        type="button"
                    >
                        A+
                    </button>
                </div>
            </Section>
            <Section title="Cover">
                <Toggle
                    label="Spinning vinyl"
                    on={vinyl}
                    onChange={(on) => setLook({ stageVinyl: on })}
                />
            </Section>
            <Section
                note={
                    hasVideo || behind ? undefined : 'This song has no music video on Hermes Music'
                }
                title="Music video"
            >
                <div className={bar.chips}>
                    <Toggle
                        disabled={!hasVideo && !behind}
                        label="Play it behind the lyrics"
                        on={behind}
                        onChange={(on) => useStageLook.setState({ behind: on })}
                    />
                    {behind && (
                        <Toggle
                            label="Blurred"
                            on={blur}
                            onChange={(on) => useStageLook.setState({ blur: on })}
                        />
                    )}
                </div>
            </Section>
        </>
    );
};

// ---------- Sound: speed, reverb, rain, A-B loop ----------
const SoundSheet = ({ phone }: { phone: boolean }) => {
    const speed = usePlayerSpeed();
    const speedId = SPEEDS.find((s) => Math.abs(s.speed - speed) < 0.01)?.id ?? 'normal';
    const ambience = useAmbience((s) => s.kind);
    const reverb = useReverb((s) => s.kind);
    const builtIn = usePlaybackType() === PlayerType.WEB;
    const loop = useLoop();
    return (
        <>
            <Section title="Speed">
                <Chips label="Speed" onChange={setSpeedPreset} options={SPEEDS} value={speedId} />
            </Section>
            <Section
                note={
                    builtIn
                        ? undefined
                        : 'Reverb needs the built-in player (Settings > Playback > Audio player)'
                }
                title="Reverb"
            >
                <Chips<ReverbKind>
                    disabled={!builtIn}
                    label="Reverb"
                    onChange={(v) => useReverb.setState({ kind: v })}
                    options={REVERBS}
                    value={reverb}
                />
            </Section>
            <Section title="Rain">
                <Chips<Ambience>
                    label="Rain"
                    onChange={(v) => {
                        unlockAmbience();
                        useAmbience.setState({ kind: v });
                    }}
                    options={AMBIENCES}
                    value={ambience}
                />
            </Section>
            {/* phones: no A-B loop (it needs a steady hand on a tiny progress bar) */}
            {!phone && (
                <Section
                    note={
                        loop.a === null
                            ? 'Play the same part over and over (handy for learning lyrics)'
                            : `${fmt(loop.a)} - ${loop.b !== null ? fmt(loop.b) : 'now pick where it ends'}`
                    }
                    title="Loop a part"
                >
                    <div className={bar.chips}>
                        <button
                            aria-pressed={loop.a !== null}
                            className={bar.chip}
                            onClick={() => setLoopPoint('a')}
                            type="button"
                        >
                            Start here
                        </button>
                        <button
                            aria-pressed={loop.b !== null}
                            className={bar.chip}
                            disabled={loop.a === null}
                            onClick={() => setLoopPoint('b')}
                            type="button"
                        >
                            End here
                        </button>
                        {(loop.a !== null || loop.b !== null) && (
                            <button className={bar.chip} onClick={clearLoop} type="button">
                                Stop looping
                            </button>
                        )}
                    </div>
                </Section>
            )}
        </>
    );
};

const Sheet = ({
    children,
    icon,
    label,
    phone,
}: {
    children: ReactNode;
    icon: RoundButtonProps['icon'];
    label: string;
    phone: boolean;
}) => (
    <Popover
        classNames={{ dropdown: bar.sheet }}
        position="bottom-end"
        trapFocus
        width={phone ? 'calc(100vw - 24px)' : 360}
    >
        <Popover.Target>
            <RoundButton icon={icon} label={label} />
        </Popover.Target>
        <Popover.Dropdown aria-label={label}>{children}</Popover.Dropdown>
    </Popover>
);

// Lyrics | Video | Cover (Video only when the song has one)
const ModeSwitch = ({ hasVideo, mode }: { hasVideo: boolean; mode: StageMode }) => (
    <div
        aria-label="What the Sour Stage shows"
        className={bar.modes}
        role="group"
        style={{ '--at': STAGE_MODES.findIndex((m) => m.id === mode) } as CSSProperties}
    >
        <span aria-hidden className={bar.thumb} />
        {STAGE_MODES.map((m) => {
            const off = m.id === 'video' && !hasVideo;
            return (
                <button
                    aria-pressed={m.id === mode}
                    className={bar.mode}
                    disabled={off}
                    key={m.id}
                    onClick={() => setStageMode(m.id)}
                    title={off ? 'This song has no music video yet' : undefined}
                    type="button"
                >
                    {m.label}
                </button>
            );
        })}
    </div>
);

export const StageTopBar = ({
    hasVideo,
    mode,
    phone,
}: {
    hasVideo: boolean;
    mode: StageMode;
    phone: boolean;
}) => {
    const { style } = useStageVisualizer();
    const soulPlay = useSoulPlay((s) => s.on);
    const behind = useStageLook((s) => s.behind) && mode !== 'video';
    // the visualizer is on screen in Cover mode, and under the lyrics on computers
    const vizShown = mode === 'cover' || (mode === 'lyrics' && !phone);
    return (
        <header
            className={clsx(bar.top, { [bar.topPhone]: phone })}
            data-stage-chrome=""
            data-tauri-drag-region=""
        >
            <div className={bar.start}>
                {phone ? (
                    <RoundButton
                        icon="arrowDownS"
                        label="Close the Sour Stage"
                        onClick={() => toggleStage(false)}
                    />
                ) : (
                    <span className={bar.mark}>Sour Stage</span>
                )}
            </div>
            <ModeSwitch hasVideo={hasVideo} mode={mode} />
            <div className={bar.end}>
                {/* the old "Behind" switch, one click away again (from Video it brings the lyrics back) */}
                {!phone && hasVideo && (
                    <RoundButton
                        icon="musicVideo"
                        label={
                            behind
                                ? 'Stop playing the video behind'
                                : 'Play the music video behind the lyrics'
                        }
                        on={behind}
                        onClick={() =>
                            useStageLook.setState({
                                behind: !behind,
                                mode: mode === 'video' ? 'lyrics' : mode,
                            })
                        }
                    />
                )}
                {style === 'soul' && vizShown && (
                    <RoundButton
                        icon="favorite"
                        label={
                            soulPlay
                                ? 'Let the SOUL dodge by itself'
                                : 'Play as the SOUL (arrow keys or WASD; hits do nothing)'
                        }
                        on={soulPlay}
                        onClick={() => useSoulPlay.setState({ on: !soulPlay })}
                    />
                )}
                <Sheet icon="palette" label="Look" phone={phone}>
                    <LookSheet hasVideo={hasVideo} />
                </Sheet>
                <Sheet icon="waves" label="Sound" phone={phone}>
                    <SoundSheet phone={phone} />
                </Sheet>
                {phone && <SleepTimerButton />}
                {!phone && (
                    <RoundButton icon="x" label="Close (Esc)" onClick={() => toggleStage(false)} />
                )}
            </div>
        </header>
    );
};
