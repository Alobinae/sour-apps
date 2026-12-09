import clsx from 'clsx';
import { forwardRef, useLayoutEffect, useState } from 'react';

import styles from './sail-artist.module.css';

import tokens from '/@/renderer/features/home/sail/sail-tokens.module.css';
import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import {
    LONG_PRESS_PLAY_BEHAVIOR,
    PlayTooltip,
} from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonClick } from '/@/renderer/features/shared/hooks/use-play-button-click';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import { Icon } from '/@/shared/components/icon/icon';
import { Play } from '/@/shared/types/types';

// (0.17) the artist pages have a Sail version on computers; phones keep their own pages
export const useSailArtist = () => {
    const sail = useIsSail();
    const phone = useIsMobile();
    return sail && !phone;
};

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// how many columns an auto-fill grid has right now, so a section can show whole rows only
export const useGridColumns = () => {
    const [element, setElement] = useState<HTMLElement | null>(null);
    const [columns, setColumns] = useState(6);
    useLayoutEffect(() => {
        if (!element) return;
        const measure = () => {
            const tracks = getComputedStyle(element)
                .gridTemplateColumns.split(' ')
                .filter((track) => track.endsWith('px'));
            if (tracks.length) setColumns(tracks.length);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, [element]);
    return { columns, ref: setElement };
};

// play / play next / add to queue for a whole section (hold a button to shuffle, as everywhere else);
// nextAndLast leaves out the play button when a bigger one is next to it
export const SectionPlay = ({
    disabled,
    nextAndLast,
    onPlay,
}: {
    disabled?: boolean;
    nextAndLast?: boolean;
    onPlay: (type: Play) => void;
}) => {
    const now = usePlayButtonClick({
        onClick: () => onPlay(Play.NOW),
        onLongPress: () => onPlay(LONG_PRESS_PLAY_BEHAVIOR[Play.NOW]),
    });
    const next = usePlayButtonClick({
        onClick: () => onPlay(Play.NEXT),
        onLongPress: () => onPlay(LONG_PRESS_PLAY_BEHAVIOR[Play.NEXT]),
    });
    const last = usePlayButtonClick({
        onClick: () => onPlay(Play.LAST),
        onLongPress: () => onPlay(LONG_PRESS_PLAY_BEHAVIOR[Play.LAST]),
    });
    return (
        <div className={styles.playGroup}>
            {!nextAndLast && (
                <PlayTooltip type={Play.NOW}>
                    <button
                        aria-label="Play"
                        className={tokens.iconButton}
                        type="button"
                        {...now.handlers}
                        {...now.props}
                        disabled={disabled || now.props.disabled}
                    >
                        <Icon icon="mediaPlay" size="md" />
                    </button>
                </PlayTooltip>
            )}
            <PlayTooltip type={Play.NEXT}>
                <button
                    aria-label="Play next"
                    className={tokens.iconButton}
                    type="button"
                    {...next.handlers}
                    {...next.props}
                    disabled={disabled || next.props.disabled}
                >
                    <Icon icon="mediaPlayNext" size="md" />
                </button>
            </PlayTooltip>
            <PlayTooltip type={Play.LAST}>
                <button
                    aria-label="Add to queue"
                    className={tokens.iconButton}
                    type="button"
                    {...last.handlers}
                    {...last.props}
                    disabled={disabled || last.props.disabled}
                >
                    <Icon icon="mediaPlayLast" size="md" />
                </button>
            </PlayTooltip>
        </div>
    );
};

// a pill-shaped search field
export const SearchPill = forwardRef<
    HTMLInputElement,
    { label: string; onChange: (value: string) => void; value: string }
>(({ label, onChange, value }, ref) => (
    <label className={styles.search}>
        <Icon icon="search" size="sm" />
        <input
            aria-label={label}
            className={styles.searchInput}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
                if (e.key === 'Escape' && value) {
                    e.stopPropagation();
                    onChange('');
                }
            }}
            placeholder={label}
            ref={ref}
            spellCheck={false}
            type="search"
            value={value}
        />
        {value && (
            <button
                aria-label="Clear the search"
                className={styles.searchClear}
                onClick={() => onChange('')}
                type="button"
            >
                <Icon icon="x" size="sm" />
            </button>
        )}
    </label>
));

SearchPill.displayName = 'SearchPill';

// two or three small choices side by side (Community / Personal, Favorite / Rating)
export const Choice = <T extends string>({
    label,
    onChange,
    options,
    value,
}: {
    label: string;
    onChange: (value: T) => void;
    options: { label: string; value: T }[];
    value: T;
}) => (
    <div aria-label={label} className={styles.tabs} role="tablist">
        {options.map((option) => (
            <button
                aria-selected={value === option.value}
                className={clsx(styles.tab, value === option.value && styles.tabOn)}
                key={option.value}
                onClick={() => onChange(option.value)}
                role="tab"
                type="button"
            >
                {option.label}
            </button>
        ))}
    </div>
);
