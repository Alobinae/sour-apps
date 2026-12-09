import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';

import { closeAllModals, openContextModal, openModal } from '@mantine/modals';
import clsx from 'clsx';
import { forwardRef, useRef, useState } from 'react';
import { useLocation } from 'react-router';

import styles from './sail-detail.module.css';

import i18n from '/@/i18n/i18n';
import { getItemImageUrl, ItemImage } from '/@/renderer/components/item-image/item-image';
import { calculateWeightedLength } from '/@/renderer/features/shared/components/library-header';
import { useSearchTermFilter } from '/@/renderer/features/shared/hooks/use-search-term-filter';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { useGeneralSettings, useSettingsStore } from '/@/renderer/store';
import { Center } from '/@/shared/components/center/center';
import { DragDropZone } from '/@/shared/components/drag-drop-zone/drag-drop-zone';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { BaseImage } from '/@/shared/components/image/image';
import { ExplicitStatus, LibraryItem } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

/*
 * (0.17) The top of a Sail album or playlist page: a big cover beside the title, the facts in one quiet line
 * and a row of pill buttons, over a soft glow made from the cover. Phones and the older looks keep their own
 * page tops (library-header.tsx).
 */

// long titles get a smaller size so they don't run over three lines
const titleSize = (title: string) => {
    const length = calculateWeightedLength(title);
    if (length <= 18) return styles.titleXl;
    if (length <= 42) return styles.titleL;
    return styles.titleM;
};

interface SailDetailTopProps {
    actions: ReactNode;
    byline?: ReactNode;
    // a slim one-line top (a playlist while its songs are scrolled, edited, or on a short window)
    compact?: boolean;
    cover: ReactNode;
    description?: ReactNode;
    eyebrow?: ReactNode;
    meta: ReactNode[];
    // 'large' for albums (the page scrolls); 'medium' leaves room for a playlist's song list under it
    size?: 'large' | 'medium';
    title: string;
}

export const SailDetailTop = forwardRef<HTMLElement, SailDetailTopProps>(
    (
        { actions, byline, compact, cover, description, eyebrow, meta, size = 'large', title },
        ref,
    ) => (
        <header
            className={clsx(
                styles.top,
                size === 'medium' && styles.topMedium,
                compact && styles.compact,
            )}
            ref={ref}
        >
            {cover}
            <div className={styles.info}>
                {eyebrow && <div className={styles.eyebrow}>{eyebrow}</div>}
                <h1 className={clsx(styles.title, titleSize(title))} title={title}>
                    {title}
                </h1>
                {byline && <div className={styles.byline}>{byline}</div>}
                {meta.length > 0 && (
                    <div className={styles.meta}>
                        {meta.map((item, index) => (
                            <span className={styles.metaItem} key={index}>
                                {item}
                            </span>
                        ))}
                    </div>
                )}
                {description && <div className={styles.description}>{description}</div>}
            </div>
            <div className={styles.actions}>{actions}</div>
        </header>
    ),
);

SailDetailTop.displayName = 'SailDetailTop';

// the cover blurred far out behind the top of the page, fading into the page's own colour
export const SailGlow = ({
    blur,
    explicitStatus,
    imageId,
    imageUrl,
    itemType,
}: {
    // how blurred, in rem (an album's "Album background image blur size" setting); a soft 80px otherwise
    blur?: number;
    explicitStatus?: ExplicitStatus | null;
    imageId?: null | string;
    imageUrl?: null | string;
    itemType: LibraryItem;
}) => {
    if (!imageId && !imageUrl) return null;
    return (
        <div
            aria-hidden
            className={styles.glow}
            style={blur == null ? undefined : ({ '--glow-blur': `${blur}rem` } as CSSProperties)}
        >
            <ItemImage
                alt=""
                className={styles.glowImage}
                containerClassName={styles.glowFrame}
                draggable={false}
                enableViewport={false}
                explicitStatus={explicitStatus ?? null}
                id={imageId}
                includeLoader={false}
                includeUnloader={false}
                itemType={itemType}
                src={imageUrl}
                type="header"
            />
        </div>
    );
};

// the same glow in one colour instead of the picture (an album with the "Album background image" setting off)
export const SailWash = ({ color }: { color?: null | string }) => {
    if (!color) return null;
    return (
        <div aria-hidden className={styles.glow}>
            <div className={styles.wash} style={{ '--wash': color } as CSSProperties} />
        </div>
    );
};

// the cover full size in a window of its own (as the older page tops do when the cover is clicked)
const openCover = (imageId: string, itemType: LibraryItem, explicit: boolean) => {
    const url = getItemImageUrl({ id: imageId, itemType });
    if (!url) return;
    openModal({
        children: (
            <Center
                onClick={() => closeAllModals()}
                style={{
                    cursor: 'pointer',
                    height: 'calc(100vh - 72px - 10px - 12px - 12px)',
                    width: '100%',
                }}
            >
                <BaseImage
                    alt="cover"
                    enableDebounce={false}
                    enableViewport={false}
                    fetchPriority="high"
                    isExplicit={explicit}
                    src={url}
                    style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }}
                    unloaderIcon="emptyImage"
                />
            </Center>
        ),
        fullScreen: true,
    });
};

interface SailCoverProps {
    blurHash?: null | string;
    dominantColor?: null | string;
    explicitStatus?: ExplicitStatus | null;
    // shown instead of the picture (a playlist with no picture of its own: a mosaic of its albums)
    fallback?: ReactNode;
    imageId?: null | string;
    imageUrl?: null | string;
    itemType: LibraryItem;
    // dropping a picture file on the cover (playlists, on servers that take uploaded pictures)
    onFileDrop?: (file: File) => Promise<void> | void;
    // buttons in the cover's corner, shown on hover (upload / remove a playlist picture)
    overlay?: ReactNode;
    thumbHash?: null | string;
}

export const SailCover = ({
    blurHash,
    dominantColor,
    explicitStatus,
    fallback,
    imageId,
    imageUrl,
    itemType,
    onFileDrop,
    overlay,
    thumbHash,
}: SailCoverProps) => {
    const { blurExplicitImages } = useGeneralSettings();
    const canOpen = !!imageId && !fallback;
    const open = () => {
        if (!imageId || !canOpen) return;
        openCover(
            imageId,
            itemType,
            blurExplicitImages && explicitStatus === ExplicitStatus.EXPLICIT,
        );
    };
    const shared = {
        'aria-label': canOpen ? 'Show the cover bigger' : undefined,
        className: clsx(styles.cover, !canOpen && styles.coverStill),
        onClick: open,
        onKeyDown: (event: KeyboardEvent) => {
            if ([' ', 'Enter'].includes(event.key)) {
                event.preventDefault();
                open();
            }
        },
        role: canOpen ? ('button' as const) : undefined,
        tabIndex: canOpen ? 0 : undefined,
    };
    const inside = (
        <>
            {fallback ?? (
                <ItemImage
                    alt=""
                    blurHash={blurHash}
                    className={styles.coverImage}
                    containerClassName={styles.coverImage}
                    dominantColor={dominantColor}
                    draggable={false}
                    enableDebounce={false}
                    enableViewport={false}
                    explicitStatus={explicitStatus ?? null}
                    fetchPriority="high"
                    id={imageId}
                    itemType={itemType}
                    src={imageUrl}
                    thumbHash={thumbHash}
                    type="header"
                />
            )}
            {overlay && (
                <div
                    className={styles.coverOverlay}
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                    role="presentation"
                >
                    {overlay}
                </div>
            )}
        </>
    );
    if (onFileDrop) {
        return (
            <DragDropZone
                accept="image/*"
                mode="file"
                onFileSelected={(file) => void onFileDrop(file)}
                {...shared}
            >
                {inside}
            </DragDropZone>
        );
    }
    return <div {...shared}>{inside}</div>;
};

// a pill button for the top's action row; in the slim top only its icon shows (the label becomes its tooltip)
export const SailAction = ({
    active,
    compact,
    disabled,
    icon,
    iconFill,
    kind,
    label,
    onClick,
    showLabel = true,
}: {
    active?: boolean;
    compact?: boolean;
    disabled?: boolean;
    icon: keyof typeof AppIcon;
    iconFill?: 'primary';
    kind?: 'play';
    label: string;
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
    // false: a round icon button everywhere (heart, more)
    showLabel?: boolean;
}) => {
    const round = !showLabel || compact;
    return (
        <button
            aria-label={label}
            aria-pressed={active}
            className={clsx(
                styles.action,
                kind === 'play' && styles.play,
                round && styles.round,
                active && styles.on,
            )}
            disabled={disabled}
            onClick={onClick}
            title={round ? label : undefined}
            type="button"
        >
            <Icon fill={iconFill} icon={icon} size={kind === 'play' ? 'lg' : 'md'} />
            {!round && <span>{label}</span>}
        </button>
    );
};

// the existing "Add to playlist" window (the same one the right-click menu opens)
export const openAddToPlaylist = (
    itemType: LibraryItem.ALBUM | LibraryItem.PLAYLIST,
    ids: string[],
) =>
    openContextModal({
        innerProps: itemType === LibraryItem.ALBUM ? { albumId: ids } : { playlistId: ids },
        modal: 'addToPlaylist',
        size: 'lg',
        title: i18n.t('page.contextMenu.addToPlaylist') as string,
    });

// "Add": play next or add to the queue (shuffled or not), or add to a playlist
export const SailAddMenu = ({
    compact,
    extra,
    onAddToPlaylist,
    onPlay,
}: {
    compact?: boolean;
    extra?: ReactNode;
    onAddToPlaylist: () => void;
    onPlay: (type: Play) => void;
}) => (
    <DropdownMenu position="bottom-start" width={250}>
        <DropdownMenu.Target>
            <button
                aria-label="Add to the queue or a playlist"
                className={clsx(styles.action, compact && styles.round)}
                title={compact ? 'Add to the queue or a playlist' : undefined}
                type="button"
            >
                <Icon icon="playlistAdd" size="md" />
                {!compact && (
                    <>
                        <span>Add</span>
                        <Icon icon="arrowDownS" size="sm" />
                    </>
                )}
            </button>
        </DropdownMenu.Target>
        <DropdownMenu.Dropdown>
            <DropdownMenu.Item
                leftSection={<Icon icon="mediaPlayNext" />}
                onClick={() => onPlay(Play.NEXT)}
            >
                Play next
            </DropdownMenu.Item>
            <DropdownMenu.Item
                leftSection={<Icon icon="mediaPlayLast" />}
                onClick={() => onPlay(Play.LAST)}
            >
                Add to the queue
            </DropdownMenu.Item>
            <DropdownMenu.Item
                leftSection={<Icon icon="mediaShuffle" />}
                onClick={() => onPlay(Play.NEXT_SHUFFLE)}
            >
                Play next, shuffled
            </DropdownMenu.Item>
            <DropdownMenu.Item
                leftSection={<Icon icon="mediaShuffle" />}
                onClick={() => onPlay(Play.LAST_SHUFFLE)}
            >
                Add to the queue, shuffled
            </DropdownMenu.Item>
            <DropdownMenu.Divider />
            <DropdownMenu.Item leftSection={<Icon icon="playlist" />} onClick={onAddToPlaylist}>
                Add to a playlist...
            </DropdownMenu.Item>
            {extra}
        </DropdownMenu.Dropdown>
    </DropdownMenu>
);

const navigationIdFromState = (state: unknown): string | undefined => {
    if (state && typeof state === 'object' && 'navigationId' in state) {
        const id = (state as { navigationId: unknown }).navigationId;
        return typeof id === 'string' ? id : undefined;
    }
    return undefined;
};

// a search box that is always there (the list's search term, as the older pages' search button sets it);
// the "search in this list" shortcut puts the cursor in it
export const SailFind = ({ placeholder }: { placeholder: string }) => {
    const { searchTerm, setSearchTerm } = useSearchTermFilter();
    const { state } = useLocation();
    const navigationId = navigationIdFromState(state);
    const input = useRef<HTMLInputElement>(null);
    const [hasText, setHasText] = useState(!!searchTerm);
    const binding = useSettingsStore((s) => s.hotkeys.bindings.localSearch);

    useHotkeys([
        [
            binding.hotkey,
            () => {
                input.current?.focus();
                input.current?.select();
            },
        ],
    ]);

    const clear = () => {
        if (input.current) input.current.value = '';
        setHasText(false);
        setSearchTerm(null);
    };

    return (
        <label className={styles.find}>
            <Icon icon="search" size="md" />
            <input
                aria-label={placeholder}
                defaultValue={searchTerm}
                key={navigationId ?? 'sail-find'}
                onChange={(event) => {
                    setHasText(!!event.target.value);
                    setSearchTerm(event.target.value || null);
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                        clear();
                        input.current?.blur();
                    }
                }}
                placeholder={placeholder}
                ref={input}
                spellCheck={false}
                type="text"
            />
            {hasText && (
                <button
                    aria-label="Clear the search"
                    className={styles.findClear}
                    onClick={clear}
                    type="button"
                >
                    <Icon icon="x" size="sm" />
                </button>
            )}
        </label>
    );
};
