import clsx from 'clsx';
import formatDuration from 'format-duration';
import {
    type ComponentPropsWithoutRef,
    forwardRef,
    type KeyboardEvent as ReactKeyboardEvent,
    type ReactNode,
    type PointerEvent as ReactPointerEvent,
    useEffect,
    useRef,
    useState,
} from 'react';

import styles from './mobile-fullscreen-player-sail.module.css';

import { GroupSeekMarks } from '/@/renderer/features/group-play/components/group-room';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import { NoteMarks } from '/@/renderer/features/sour/components/extras10';
import { useHeardVersionHeart } from '/@/renderer/features/sour/versions/version-picker';
import { usePlayerSong, usePlayerTimestamp } from '/@/renderer/store';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { LibraryItem } from '/@/shared/types/domain-types';

// (0.17) The pieces of Sail's Now Playing on phones (mobile-fullscreen-player-sail.tsx): the round bubble buttons,
// the heart, the seek line and the cover's glow behind everything.

type BubbleProps = Omit<ComponentPropsWithoutRef<'button'>, 'children'> & {
    children?: ReactNode;
    icon?: keyof typeof AppIcon;
    label: string;
    on?: boolean;
    // a drawing from the pixel set by its own name (while the pixel set is on)
    pixel?: string;
    size?: 'big' | 'small';
};

// a round glass button (the bubbles under the player, the close and menu buttons at the top)
export const Bubble = forwardRef<HTMLButtonElement, BubbleProps>(
    ({ children, className, icon, label, on, pixel, size, ...props }, ref) => (
        <button
            aria-label={label}
            aria-pressed={on === undefined ? undefined : on}
            className={clsx(
                styles.bubble,
                size === 'small' && styles.bubbleSmall,
                on && styles.on,
                className,
            )}
            ref={ref}
            title={label}
            type="button"
            {...props}
        >
            {icon ? (
                <Icon fill={on ? 'inherit' : undefined} icon={icon} pixel={pixel} size={20} />
            ) : (
                children
            )}
        </button>
    ),
);

Bubble.displayName = 'Bubble';

// the heart: the song's, or (0.15.1) the version's you're hearing
export const HeartBubble = () => {
    const song = usePlayerSong();
    const versionHeart = useHeardVersionHeart();
    const add = useCreateFavorite({});
    const remove = useDeleteFavorite({});
    const on = versionHeart ? versionHeart.on : !!song?.userFavorite;
    const toggle = () => {
        if (versionHeart) {
            versionHeart.toggle();
            return;
        }
        if (!song?.id) return;
        const args = {
            apiClientProps: { serverId: song._serverId || '' },
            query: { id: [song.id], type: LibraryItem.SONG },
        };
        if (song.userFavorite) remove.mutate(args);
        else add.mutate(args);
    };
    const label = versionHeart
        ? `${on ? 'Unfavorite' : 'Favorite'} the ${versionHeart.label} version`
        : on
          ? 'Unfavorite'
          : 'Favorite';
    return (
        <Bubble disabled={!song} label={label} on={on} onClick={toggle}>
            <Icon fill={on ? 'inherit' : undefined} icon="favorite" size={20} />
        </Bubble>
    );
};

// ---------- the seek line: a finger-sized track, the times under it ----------
const SEEK_RESOLVE_MS = 1000;

export const Seek = () => {
    const song = usePlayerSong();
    const duration = song?.duration ? song.duration / 1000 : 0;
    const time = usePlayerTimestamp();
    const { mediaSeekToTimestamp } = usePlayer();
    const trackRef = useRef<HTMLDivElement>(null);
    const [drag, setDrag] = useState<null | number>(null);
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
        if (!rect || !rect.width) return 0;
        const x = Math.min(rect.width, Math.max(0, clientX - rect.left));
        return (x / rect.width) * duration;
    };
    const seek = (seconds: number) => {
        releasedAt.current = Date.now();
        setPending(seconds);
        mediaSeekToTimestamp(seconds);
    };

    const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!duration || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(at(e.clientX));
    };
    const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (drag !== null) setDrag(at(e.clientX));
    };
    const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (drag === null) return;
        seek(at(e.clientX));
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
    const left = Math.max(0, duration - shown);

    return (
        <div className={clsx(styles.seek, drag !== null && styles.seeking)} data-np-noswipe="">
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
            <div className={styles.times}>
                <span>{formatDuration(Math.min(shown, duration) * 1000)}</span>
                <span>-{formatDuration(left * 1000)}</span>
            </div>
        </div>
    );
};

// The cover, 24 by 24 pixels, stretched and blurred behind everything: the cover's colours, for nearly nothing (a
// canvas can show a picture from the music server even when it can't read its pixels). A new cover fades in over
// the old one.
export const CoverGlow = ({ src }: { src?: null | string }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        if (!src) return undefined;
        const img = new Image();
        let frame = 0;
        img.onload = () => {
            const ctx = ref.current?.getContext('2d');
            if (!ctx) return;
            let step = 0;
            const blend = () => {
                step += 1;
                ctx.globalAlpha = step >= 24 ? 1 : 0.14;
                ctx.drawImage(img, 0, 0, 24, 24);
                if (step < 24) frame = requestAnimationFrame(blend);
            };
            blend();
        };
        img.src = src;
        return () => {
            img.onload = null;
            cancelAnimationFrame(frame);
        };
    }, [src]);
    return <canvas aria-hidden className={styles.glow} height={24} ref={ref} width={24} />;
};
