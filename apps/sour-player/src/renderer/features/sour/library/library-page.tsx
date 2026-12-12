import clsx from 'clsx';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import styles from './library-page.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import {
    SailListFrame,
    SailListTitle,
    SailMenuPill,
} from '/@/renderer/features/shared/sail/sail-list';
import shared from '/@/renderer/features/shared/sail/sail-list.module.css';
import { usePhoneTitle } from '/@/renderer/features/sour/mobile/phone-store';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { LibraryItem, type Song } from '/@/shared/types/domain-types';
import { ListDisplayType } from '/@/shared/types/types';

/*
 * (0.17) The frame of the Instrumentals and Versions pages: the shared Sail list page pieces (title, count,
 * Play / Shuffle, one row of pills) on top and a list that scrolls by itself under them, like Library > Songs.
 */

export const LibraryPage = ({
    actions,
    children,
    note,
    title,
    toolbar,
}: {
    actions?: ReactNode;
    children: ReactNode;
    note?: ReactNode;
    title: string;
    toolbar: ReactNode;
}) => {
    // phones: the name in the top bar
    usePhoneTitle(title);
    return (
        <AnimatedPage>
            {/* (no box of its own: a name for the older looks' few rules in the stylesheet) */}
            <div className={styles.page}>
                <SailListFrame
                    display={ListDisplayType.TABLE}
                    header={
                        <>
                            <SailListTitle actions={actions} note={note} title={title} />
                            {toolbar}
                        </>
                    }
                >
                    <div className={styles.scroll}>{children}</div>
                </SailListFrame>
            </div>
        </AnimatedPage>
    );
};

// ---------- what the address remembers (so Back, Forward and Reload keep the page as it was) ----------

export const useUrlChoice = (name: string): [string, (value: string) => void] => {
    const [params, setParams] = useSearchParams();
    const value = params.get(name) || '';
    const set = (next: string) =>
        setParams(
            (prev) => {
                const out = new URLSearchParams(prev);
                if (next) out.set(name, next);
                else out.delete(name);
                return out;
            },
            { replace: true },
        );
    return [value, set];
};

// "Sort: Title ▾" (the first option is the page's usual order: '' in the address)
export const SortPill = ({
    onPick,
    options,
    value,
}: {
    onPick: (value: string) => void;
    options: { label: string; value: string }[];
    value: string;
}) => (
    <SailMenuPill
        icon="sort"
        label="Sort"
        onPick={onPick}
        options={options}
        value={options.some((option) => option.value === value) ? value : ''}
    />
);

// All / Instrumental / Live ... (one at a time)
export const ChoiceChips = ({
    label,
    onPick,
    options,
    value,
}: {
    label: string;
    onPick: (value: string) => void;
    options: { label: string; value: string }[];
    value: string;
}) => (
    <div aria-label={label} className={styles.chips} role="radiogroup">
        {options.map((option) => {
            const on = option.value === value;
            return (
                <button
                    aria-checked={on}
                    className={clsx(shared.tool, on && shared.toolOn)}
                    key={option.value || 'all'}
                    onClick={() => onPick(option.value)}
                    role="radio"
                    type="button"
                >
                    {option.label}
                </button>
            );
        })}
    </div>
);

// a round button in the row of pills
export const RoundTool = ({
    busy,
    icon,
    label,
    onClick,
}: {
    busy?: boolean;
    icon: keyof typeof AppIcon;
    label: string;
    onClick: () => void;
}) => (
    <button
        aria-label={label}
        className={shared.round}
        disabled={busy}
        onClick={onClick}
        title={label}
        type="button"
    >
        <Icon animate={busy ? 'spin' : undefined} icon={icon} size="md" />
    </button>
);

export const Empty = ({ children, title }: { children?: ReactNode; title: string }) => (
    <div className={clsx(shared.empty, styles.empty)}>
        <span className={shared.emptyTitle}>{title}</span>
        {children && <span className={styles.emptyNote}>{children}</span>}
    </div>
);

// a song's cover (an empty tile until the song is known)
export const SongCover = ({
    className,
    serverId,
    song,
}: {
    className?: string;
    serverId: string;
    song?: null | Song;
}) => (
    <span className={clsx(styles.cover, className)}>
        {song && (
            <ItemImage
                className={styles.coverImage}
                containerClassName={styles.coverImage}
                id={song.imageId}
                itemType={LibraryItem.SONG}
                serverId={serverId}
                src={song.imageUrl}
                type="table"
            />
        )}
    </span>
);

// ---------- long lists: a first part, and more as the end comes near ----------

export const useShownCount = (total: number, resetKey: string, step: number) => {
    const [state, setState] = useState({ count: step, key: resetKey });
    const count = state.key === resetKey ? state.count : step;
    const ref = useRef<HTMLDivElement>(null);
    const more = count < total;
    useEffect(() => {
        const el = ref.current;
        if (!el || !more || typeof IntersectionObserver === 'undefined') return undefined;
        const watch = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting))
                setState({ count: count + step, key: resetKey });
        });
        watch.observe(el);
        return () => watch.disconnect();
    }, [count, more, resetKey, step]);
    return {
        // sits over the last stretch of the list, so the next part is there before the end shows
        sentinel: more ? <div aria-hidden className={styles.sentinel} ref={ref} /> : null,
        shown: Math.min(count, total),
    };
};
