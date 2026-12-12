import clsx from 'clsx';
import { Command } from 'cmdk';
import {
    type KeyboardEvent as ReactKeyboardEvent,
    type MouseEvent as ReactMouseEvent,
    type ReactNode,
} from 'react';

import styles from './sail-search.module.css';

import { type SailAction } from '/@/renderer/features/search/sail/sail-actions';
import { Icon } from '/@/shared/components/icon/icon';

// The pieces the Sail search pop-up is built from (the home list and the results both use them).

// A button inside the pop-up: Enter and Space press the button, not the selected result, and a click
// leaves the cursor in the search field.
export const quiet = {
    onKeyDown: (event: ReactKeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    },
    onMouseDown: (event: ReactMouseEvent) => event.preventDefault(),
};

export const Section = ({
    children,
    onSeeAll,
    stale,
    title,
}: {
    children: ReactNode;
    onSeeAll?: () => void;
    // answers to an earlier text, kept in place while the next ones load: dimmed, and nothing in
    // them can be clicked
    stale?: boolean;
    title: string;
}) => (
    <section className={clsx(styles.section, stale && styles.behind)} inert={stale}>
        <div className={styles.head}>
            <h3 className={styles.title}>{title}</h3>
            {onSeeAll && (
                <button className={styles.seeAll} onClick={onSeeAll} type="button" {...quiet}>
                    See all
                </button>
            )}
        </div>
        {children}
    </section>
);

// the app's places: a pixel drawing over a short name
export const Tiles = ({
    act,
    places,
}: {
    act: (action: SailAction) => void;
    places: SailAction[];
}) => (
    <div className={styles.tiles}>
        {places.map((place) => (
            <Command.Item
                className={styles.tile}
                key={place.id}
                onSelect={() => act(place)}
                value={`place-${place.id}`}
            >
                <Icon icon={place.icon} pixel={place.pixel} size={24} />
                <span className={styles.tileName}>{place.label}</span>
            </Command.Item>
        ))}
    </div>
);

// the commands: a drawing, the name, and a quiet hint at the right
export const Rows = ({
    act,
    commands,
}: {
    act: (action: SailAction) => void;
    commands: SailAction[];
}) => (
    <div className={styles.rows}>
        {commands.map((command) => (
            <Command.Item
                className={styles.row}
                key={command.id}
                onSelect={() => act(command)}
                value={`do-${command.id}`}
            >
                <span className={styles.rowIcon}>
                    <Icon icon={command.icon} pixel={command.pixel} size={18} />
                </span>
                <span className={styles.rowName}>{command.label}</span>
                {command.hint && <span className={styles.hint}>{command.hint}</span>}
            </Command.Item>
        ))}
    </div>
);
