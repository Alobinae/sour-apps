import clsx from 'clsx';
import { ReactNode, useCallback } from 'react';

import { RowPlayControlPopover } from '../../row-play-control-popover';
import styles from './row-index-column.module.css';

import {
    ItemTableListInnerColumn,
    TableColumnContainer,
    TableColumnTextContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { useIsSailTable } from '/@/renderer/components/item-list/item-table-list/sail-table';
import { ItemListItem } from '/@/renderer/components/item-list/types';
import { ItemRowPlayControls } from '/@/renderer/features/shared/components/item-row-play-controls';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Flex } from '/@/shared/components/flex/flex';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { Play } from '/@/shared/types/types';

export const RowPlayControlCell = (
    props: ItemTableListInnerColumn & {
        indexContent: ReactNode;
        onPlay: (playType: Play) => void;
        showPlayControls: boolean;
    },
) => {
    const {
        controls,
        data,
        enableExpansion,
        getRowItem,
        indexContent,
        internalState,
        itemType,
        onPlay,
        rowIndex,
        showPlayControls,
    } = props;

    // (0.17) Sail on a computer: the number sits in a small round chip (tables.css)
    const sail = useIsSailTable();

    const handleExpand = useCallback(
        (e: React.MouseEvent<HTMLButtonElement>) => {
            e.stopPropagation();
            const item = (getRowItem?.(rowIndex) ?? data[rowIndex]) as ItemListItem;
            const rowId = internalState.extractRowId(item);
            const index = rowId ? internalState.findItemIndex(rowId) : -1;
            controls.onExpand?.({
                event: e,
                index,
                internalState,
                item,
                itemType,
            });
        },
        [controls, data, getRowItem, internalState, itemType, rowIndex],
    );

    const getIndexDisplay = (useMutedText: boolean) => {
        const hideOnHoverClass = enableExpansion ? 'hide-on-hover' : undefined;

        if (typeof indexContent === 'number') {
            return useMutedText ? (
                <Text className={hideOnHoverClass} isMuted isNoSelect>
                    {indexContent}
                </Text>
            ) : (
                indexContent
            );
        }

        return <span className={hideOnHoverClass}>{indexContent}</span>;
    };

    // Sail: the chip around the number. Where the row can be played from this cell, the chip turns into a play
    // arrow while the pointer is on the row (the bubble with play now / next / last still opens above it).
    const inChip = (display: ReactNode, withPlay: boolean) => {
        if (!sail) return display;
        return (
            <span className="sour-row-chip">
                {display}
                {withPlay && typeof indexContent === 'number' && (
                    <button
                        aria-label="Play"
                        className="sour-row-chip-play"
                        onClick={(e) => {
                            e.stopPropagation();
                            // (the second click of a double-click: the song is already starting)
                            if (e.detail > 1) return;
                            onPlay(Play.NOW);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                        tabIndex={-1}
                        type="button"
                    >
                        <Icon icon="mediaPlay" size={12} />
                    </button>
                )}
            </span>
        );
    };

    const expansionTarget = (
        <div className={styles.playTarget}>
            {inChip(getIndexDisplay(true), false)}
            <div className={clsx(styles.expand, 'hover-only')}>
                <ActionIcon
                    icon="arrowDownS"
                    iconProps={{ color: 'muted', size: 'md' }}
                    onClick={handleExpand}
                    size="xs"
                    variant="subtle"
                />
            </div>
        </div>
    );

    if (enableExpansion) {
        return (
            <TableColumnContainer {...props} className={styles.expansionCell}>
                <div className={styles.expansionInner}>
                    {showPlayControls ? (
                        <RowPlayControlPopover content={<ItemRowPlayControls onPlay={onPlay} />}>
                            {expansionTarget}
                        </RowPlayControlPopover>
                    ) : (
                        expansionTarget
                    )}
                </div>
            </TableColumnContainer>
        );
    }

    if (!showPlayControls) {
        return (
            <TableColumnTextContainer {...props}>
                {inChip(getIndexDisplay(false), false)}
            </TableColumnTextContainer>
        );
    }

    return (
        <TableColumnTextContainer {...props} className={styles.fullSizeContent}>
            <RowPlayControlPopover content={<ItemRowPlayControls onPlay={onPlay} />}>
                <Flex className={styles.indexContent} justify="center" w="100%">
                    {inChip(getIndexDisplay(false), true)}
                </Flex>
            </RowPlayControlPopover>
        </TableColumnTextContainer>
    );
};
