import type { DataRow } from '/@/renderer/components/item-card/item-card';

import clsx from 'clsx';
import { CSSProperties, memo, MouseEvent, Ref, useMemo, useState } from 'react';
import { Link } from 'react-router';

import styles from './sail-item-card.module.css';

import {
    createExpandHandler,
    createFavoriteHandler,
    createMoreHandler,
    createPlayHandler,
    createRatingChangeHandler,
    moreDoubleClickHandler,
} from '/@/renderer/components/item-card/item-card-controls';
import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { ItemListStateActions } from '/@/renderer/components/item-list/helpers/item-list-state';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { PlayTooltip } from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonClick } from '/@/renderer/features/shared/hooks/use-play-button-click';
import { useIsMutatingCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useIsMutatingDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import { useIsMutatingRating } from '/@/renderer/features/shared/mutations/set-rating-mutation';
import { Icon } from '/@/shared/components/icon/icon';
import { Rating } from '/@/shared/components/rating/rating';
import {
    Album,
    AlbumArtist,
    Artist,
    Genre,
    LibraryItem,
    Playlist,
    ServerType,
    Song,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';
import { stringToColor } from '/@/shared/utils/string-to-color';

/*
 * (0.17) The Sail cover card (docs/sail.md). ItemCard draws this in the Sail look; it keeps ItemCard's own
 * clicks, selection, drag and drop and context menu (they come in as props).
 *
 * On computers the card is a "plate": a small panel of its own (surface, a line, 22px corners) holding the
 * cover (round for artists) and its caption: the name, a second line, and whatever else the card shows as
 * one more muted line. The pointer or the keyboard on it tints the plate with the accent, lifts it 3px and
 * brings the round accent play button to the cover's bottom-right corner, over the caption's top edge, with
 * the heart and "more" in the cover's top-right corner.
 *
 * On phones (touch) it is the bare cover with its lines under it, and nothing waits for a hover: the play
 * button always shows and a long-press opens the menu.
 */

type CardData = Album | AlbumArtist | Artist | Genre | Playlist | Song;

// the text under the cover, in px (the grid list sizes its rows with these)
export const SAIL_CARD_TEXT = {
    gap: 10,
    sub: 18,
    title: 20,
};

// a plate's caption never has more than three lines: the name, the second line, and the rest in one
export const SAIL_PLATE_LINES = 3;

// the height of a plate's caption (computers; the grid list is the only thing that draws plates)
export const sailCardTextHeight = (rowCount: number) => {
    const lines = Math.min(rowCount, SAIL_PLATE_LINES);
    return lines > 0
        ? SAIL_CARD_TEXT.gap + SAIL_CARD_TEXT.title + SAIL_CARD_TEXT.sub * (lines - 1)
        : 0;
};

const ROUND_TYPES = new Set<LibraryItem>([LibraryItem.ALBUM_ARTIST, LibraryItem.ARTIST]);

const isRoundItem = (data: CardData | undefined, itemType: LibraryItem) => {
    const type =
        data && '_itemType' in data && data._itemType ? (data._itemType as LibraryItem) : itemType;
    return ROUND_TYPES.has(type);
};

interface SailItemCardProps {
    compact?: boolean;
    controls?: ItemControls;
    data: CardData;
    dragRef?: Ref<HTMLDivElement>;
    enableExpansion?: boolean;
    // false in virtualized grids: the cover loads as soon as the card mounts (no viewport wait)
    enableViewport?: boolean;
    imageFetchPriority?: 'auto' | 'high' | 'low';
    internalState?: ItemListStateActions;
    isDragging?: boolean;
    isRound?: boolean;
    isSelected?: boolean;
    itemType: LibraryItem;
    // where the cover goes when it is a link (null: the cover is not a link)
    linkTo: null | string;
    onContextMenu: (e: MouseEvent<HTMLElement>) => void;
    onCoverClick: (e: MouseEvent<HTMLElement>) => void;
    onLinkDragStart: (e: React.DragEvent<HTMLAnchorElement>) => void;
    rows: DataRow[];
    showFavorite: boolean;
    showRating: boolean;
    // a phone: the play button always shows (there's no hover), a long-press opens the menu
    touch?: boolean;
    withControls?: boolean;
}

export const SailItemCard = ({
    compact,
    controls,
    data,
    dragRef,
    enableExpansion,
    enableViewport = true,
    imageFetchPriority,
    internalState,
    isDragging,
    isRound,
    isSelected,
    itemType,
    linkTo,
    onContextMenu,
    onCoverClick,
    onLinkDragStart,
    rows,
    showFavorite,
    showRating,
    touch,
    withControls,
}: SailItemCardProps) => {
    const [hovered, setHovered] = useState(false);
    // the keyboard is on the card (its cover or one of its buttons)
    const [focused, setFocused] = useState(false);
    // computers: the plate. The whole plate answers to the pointer, not only the cover.
    const plate = !touch;
    const live = hovered || focused;
    const round = isRound || isRoundItem(data, itemType);
    const lines = rows.filter((row): row is DataRow => !!row);

    const isFavorite = 'userFavorite' in data && !!data.userFavorite;
    const userRating =
        'userRating' in data && typeof data.userRating === 'number' ? data.userRating : null;
    const hasRating = showRating && userRating !== null && userRating > 0;

    const cover = (
        <SailCover
            data={data}
            enableViewport={enableViewport}
            fetchPriority={imageFetchPriority}
            itemType={itemType}
        />
    );

    return (
        <div
            className={clsx(styles.card, {
                [styles.compact]: compact,
                [styles.dragging]: isDragging,
                [styles.live]: plate && live,
                [styles.plate]: plate,
                [styles.selected]: isSelected,
                [styles.touch]: touch,
            })}
            onBlur={
                plate
                    ? (e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                              setFocused(false);
                          }
                      }
                    : undefined
            }
            onContextMenu={plate ? onContextMenu : undefined}
            onFocus={
                plate
                    ? (e) => {
                          if ((e.target as HTMLElement).matches(':focus-visible')) setFocused(true);
                      }
                    : undefined
            }
            onMouseEnter={plate ? () => setHovered(true) : undefined}
            onMouseLeave={plate ? () => setHovered(false) : undefined}
            ref={dragRef}
        >
            <div
                className={clsx(styles.art, { [styles.round]: round })}
                onContextMenu={plate ? undefined : onContextMenu}
                onMouseEnter={plate ? undefined : () => setHovered(true)}
                onMouseLeave={plate ? undefined : () => setHovered(false)}
            >
                {linkTo ? (
                    <Link
                        className={styles.cover}
                        draggable={false}
                        onClick={onCoverClick}
                        onDragStart={onLinkDragStart}
                        state={{ item: data }}
                        to={linkTo}
                    >
                        {cover}
                    </Link>
                ) : (
                    <div className={styles.cover} onClick={onCoverClick}>
                        {cover}
                    </div>
                )}
                {(showFavorite && isFavorite) || hasRating ? (
                    <div className={styles.marks}>
                        {showFavorite && isFavorite && (
                            <span aria-label="In your favorites" className={styles.mark}>
                                <Icon color="primary" fill="primary" icon="favorite" size={12} />
                            </span>
                        )}
                        {hasRating && (
                            <span
                                aria-label={`Rated ${userRating}`}
                                className={clsx(styles.mark, styles.rateMark)}
                            >
                                <Icon fill="primary" icon="star" size={11} />
                                {userRating}
                            </span>
                        )}
                    </div>
                ) : null}
                {compact && lines.length > 0 && (
                    <div className={styles.overlay}>
                        <CardLines data={data} rows={lines} />
                    </div>
                )}
                {withControls && touch && controls?.onPlay && (
                    <SailTouchPlay
                        controls={controls}
                        internalState={internalState}
                        item={data}
                        itemType={itemType}
                    />
                )}
                {withControls && live && !touch && (
                    <SailCardControls
                        controls={controls}
                        enableExpansion={enableExpansion}
                        internalState={internalState}
                        isFavorite={isFavorite}
                        item={data}
                        itemType={itemType}
                        showFavorite={showFavorite}
                        showRating={showRating}
                    />
                )}
            </div>
            {!compact && lines.length > 0 && (
                <div className={styles.text}>
                    {plate ? (
                        <PlateLines data={data} rows={lines} />
                    ) : (
                        <CardLines data={data} rows={lines} />
                    )}
                </div>
            )}
        </div>
    );
};

// while the list is still loading a card: the same shape, empty
export const SailItemCardPlaceholder = ({
    compact,
    data,
    isRound,
    itemType,
    rowCount,
    touch,
}: {
    compact?: boolean;
    data?: CardData;
    isRound?: boolean;
    itemType: LibraryItem;
    rowCount: number;
    // a phone: the bare cover; a computer draws the same plate as the card
    touch?: boolean;
}) => {
    const round = isRound || isRoundItem(data, itemType);
    const lineCount = touch ? rowCount : Math.min(rowCount, SAIL_PLATE_LINES);
    return (
        <div
            aria-hidden
            className={clsx(styles.card, {
                [styles.compact]: compact,
                [styles.plate]: !touch,
                [styles.resting]: !touch,
            })}
        >
            <div className={clsx(styles.art, { [styles.round]: round })}>
                <div className={clsx(styles.cover, styles.waiting)} />
            </div>
            {!compact && lineCount > 0 && (
                <div className={styles.text}>
                    {Array.from({ length: lineCount }, (_, index) => (
                        <div
                            className={clsx(styles.line, index ? styles.sub : styles.title)}
                            key={index}
                        >
                            <span
                                className={styles.lineWaiting}
                                style={{ width: index ? '45%' : '70%' } as CSSProperties}
                            />
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

const SailCover = memo(
    ({
        data,
        enableViewport,
        fetchPriority,
        itemType,
    }: {
        data: CardData;
        enableViewport: boolean;
        fetchPriority?: 'auto' | 'high' | 'low';
        itemType: LibraryItem;
    }) => {
        if (itemType === LibraryItem.GENRE && 'name' in data && typeof data.name === 'string') {
            return <GenreCover name={data.name} />;
        }
        const withArt = data as Album | AlbumArtist | Playlist | Song;
        return (
            <ItemImage
                blurHash={withArt.blurHash}
                className={styles.image}
                containerClassName={styles.image}
                dominantColor={(data as Album | AlbumArtist | Playlist).dominantColor}
                enableDebounce={false}
                enableViewport={enableViewport}
                explicitStatus={'explicitStatus' in data ? data.explicitStatus : null}
                fetchPriority={fetchPriority}
                id={(data as { imageId?: string }).imageId}
                itemType={itemType}
                src={(data as { imageUrl?: string }).imageUrl}
                thumbHash={withArt.thumbHash}
                type="itemCard"
            />
        );
    },
);

SailCover.displayName = 'SailCover';

const GenreCover = ({ name }: { name: string }) => {
    const { color, isLight } = useMemo(() => stringToColor(name), [name]);
    return (
        <div
            className={clsx(styles.image, styles.genre)}
            style={{ backgroundColor: color, color: isLight ? '#000' : '#fff' }}
        >
            <span>{name}</span>
        </div>
    );
};

const CardLines = ({ data, rows }: { data: CardData; rows: DataRow[] }) => (
    <>
        {rows.map((row, index) => (
            <CardLine data={data} index={index} key={row.id} row={row} />
        ))}
    </>
);

const CardLine = memo(({ data, index, row }: { data: CardData; index: number; row: DataRow }) => {
    const content = useMemo(() => row.format(data), [data, row]);
    return (
        <div
            className={clsx(styles.line, index === 0 ? styles.title : styles.sub, {
                [styles.center]: row.align === 'center',
                [styles.end]: row.align === 'end',
            })}
        >
            {content || ' '}
        </div>
    );
});

CardLine.displayName = 'CardLine';

// a plate's caption: the name, the second line, and every line after that side by side in one muted line
const PlateLines = ({ data, rows }: { data: CardData; rows: DataRow[] }) => {
    const first = rows.slice(0, SAIL_PLATE_LINES - 1);
    const rest = rows.slice(SAIL_PLATE_LINES - 1);
    return (
        <>
            <CardLines data={data} rows={first} />
            {rest.length === 1 && <CardLine data={data} index={2} row={rest[0]} />}
            {rest.length > 1 && <PlateRestLine data={data} rows={rest} />}
        </>
    );
};

const PlateRestLine = memo(({ data, rows }: { data: CardData; rows: DataRow[] }) => {
    const parts = useMemo(
        () =>
            rows
                .map((row) => ({ content: row.format(data), id: row.id }))
                .filter((part) => !!part.content || part.content === 0),
        [data, rows],
    );
    return (
        <div
            className={clsx(styles.line, styles.sub, styles.rest, {
                [styles.center]: rows[0]?.align === 'center',
                [styles.end]: rows[0]?.align === 'end',
            })}
        >
            {parts.length > 0
                ? parts.map((part) => (
                      <span className={styles.restPart} key={part.id}>
                          {part.content}
                      </span>
                  ))
                : ' '}
        </div>
    );
});

PlateRestLine.displayName = 'PlateRestLine';

// ---- what shows on the cover while the pointer is on it ----

const stop = (e: MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
};

const SailCardControls = ({
    controls,
    enableExpansion,
    internalState,
    isFavorite,
    item,
    itemType,
    showFavorite,
    showRating,
}: {
    controls?: ItemControls;
    enableExpansion?: boolean;
    internalState?: ItemListStateActions;
    isFavorite: boolean;
    item: CardData;
    itemType: LibraryItem;
    showFavorite: boolean;
    showRating: boolean;
}) => {
    const playNow = useMemo(
        () => createPlayHandler(controls, item, internalState, itemType, Play.NOW),
        [controls, item, internalState, itemType],
    );
    const playShuffle = useMemo(
        () => createPlayHandler(controls, item, internalState, itemType, Play.SHUFFLE),
        [controls, item, internalState, itemType],
    );
    const favorite = useMemo(
        () => createFavoriteHandler(controls, item, internalState, itemType),
        [controls, item, internalState, itemType],
    );
    const rate = useMemo(
        () => createRatingChangeHandler(controls, item, internalState, itemType),
        [controls, item, internalState, itemType],
    );
    const more = useMemo(
        () => createMoreHandler(controls, item, internalState, itemType),
        [controls, item, internalState, itemType],
    );
    const expand = useMemo(
        () => createExpandHandler(controls, item, internalState, itemType),
        [controls, item, internalState, itemType],
    );

    const canRate =
        !!controls?.onRating &&
        showRating &&
        (item._serverType === ServerType.NAVIDROME || item._serverType === ServerType.SUBSONIC);

    return (
        <div className={styles.controls}>
            {canRate && (
                <div className={clsx(styles.glass, styles.rating)} onMouseDown={stop}>
                    <RatingControl
                        onChange={rate}
                        rating={(item as { userRating?: null | number }).userRating ?? 0}
                    />
                </div>
            )}
            <div className={styles.corner}>
                {controls?.onFavorite && showFavorite && (
                    <FavoriteControl isFavorite={isFavorite} onClick={favorite} />
                )}
                {controls?.onMore && (
                    <button
                        aria-label="More"
                        className={clsx(styles.glass, styles.small)}
                        onClick={(e) => {
                            stop(e);
                            more(e);
                        }}
                        onDoubleClick={moreDoubleClickHandler}
                        onMouseDown={stop}
                        title="More"
                        type="button"
                    >
                        <Icon icon="ellipsisHorizontal" size={16} />
                    </button>
                )}
            </div>
            {controls?.onExpand && enableExpansion && (
                <button
                    aria-label="Show the songs"
                    className={clsx(styles.glass, styles.small, styles.expand)}
                    onClick={(e) => {
                        stop(e);
                        expand(e);
                    }}
                    onMouseDown={stop}
                    title="Show the songs"
                    type="button"
                >
                    <Icon icon="arrowDownS" size={16} />
                </button>
            )}
            {controls?.onPlay && <PlayControl onClick={playNow} onLongPress={playShuffle} />}
        </div>
    );
};

// phones: just the play button, always there (a long-press on it shuffles, so it doesn't open the menu too)
const SailTouchPlay = ({
    controls,
    internalState,
    item,
    itemType,
}: {
    controls?: ItemControls;
    internalState?: ItemListStateActions;
    item: CardData;
    itemType: LibraryItem;
}) => {
    const playNow = useMemo(
        () => createPlayHandler(controls, item, internalState, itemType, Play.NOW),
        [controls, item, internalState, itemType],
    );
    const playShuffle = useMemo(
        () => createPlayHandler(controls, item, internalState, itemType, Play.SHUFFLE),
        [controls, item, internalState, itemType],
    );
    return (
        <div
            className={styles.controls}
            onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
            }}
        >
            <PlayControl onClick={playNow} onLongPress={playShuffle} />
        </div>
    );
};

const PlayControl = ({
    onClick,
    onLongPress,
}: {
    onClick: (e: MouseEvent<HTMLButtonElement>) => void;
    onLongPress: (e: MouseEvent<HTMLButtonElement>) => void;
}) => {
    const { handlers, props } = usePlayButtonClick({ onClick, onLongPress });
    return (
        <PlayTooltip type={Play.NOW}>
            <button
                aria-label="Play"
                className={styles.play}
                type="button"
                {...handlers}
                {...props}
            >
                <Icon icon="mediaPlay" size="lg" />
            </button>
        </PlayTooltip>
    );
};

const FavoriteControl = ({
    isFavorite,
    onClick,
}: {
    isFavorite: boolean;
    onClick: (e: MouseEvent<HTMLButtonElement>) => void;
}) => {
    const creating = useIsMutatingCreateFavorite();
    const deleting = useIsMutatingDeleteFavorite();
    return (
        <button
            aria-label={isFavorite ? 'Take out of your favorites' : 'Add to your favorites'}
            aria-pressed={isFavorite}
            className={clsx(styles.glass, styles.small, { [styles.on]: isFavorite })}
            disabled={creating || deleting}
            onClick={(e) => {
                stop(e);
                onClick(e);
            }}
            onDoubleClick={stop}
            onMouseDown={stop}
            title={isFavorite ? 'Take out of your favorites' : 'Add to your favorites'}
            type="button"
        >
            <Icon
                color={isFavorite ? 'primary' : undefined}
                fill={isFavorite ? 'primary' : undefined}
                icon="favorite"
                size={16}
            />
        </button>
    );
};

const RatingControl = ({
    onChange,
    rating,
}: {
    onChange: (rating: number) => void;
    rating: number;
}) => {
    const busy = useIsMutatingRating();
    return (
        <Rating
            onChange={onChange}
            onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
            }}
            readOnly={busy}
            size="xs"
            value={rating}
        />
    );
};
