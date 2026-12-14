import type { SelectProps as MantineSelectProps } from '@mantine/core';

import { Select as MantineSelect } from '@mantine/core';
import clsx from 'clsx';
import { CSSProperties } from 'react';

import styles from './select.module.css';

export interface SelectProps extends MantineSelectProps {
    maxWidth?: CSSProperties['maxWidth'];
    width?: CSSProperties['width'];
}

// Mantine throws (and the page crashes) when two options share a value, e.g. sound outputs that come without
// an id: the first of each value is kept
const uniqueOptions = (data: SelectProps['data']): SelectProps['data'] => {
    if (!Array.isArray(data)) return data;
    const seen = new Set<string>();
    const keep = (value: string) => !seen.has(value) && !!seen.add(value);
    const valueOf = (item: unknown) =>
        typeof item === 'string' ? item : String((item as { value?: unknown })?.value ?? '');
    return data
        .map((item) =>
            item && typeof item === 'object' && 'group' in item && Array.isArray(item.items)
                ? { ...item, items: item.items.filter((x) => keep(valueOf(x))) }
                : item,
        )
        .filter((item) =>
            item && typeof item === 'object' && 'group' in item ? true : keep(valueOf(item)),
        ) as SelectProps['data'];
};

export const Select = ({
    allowDeselect = false,
    classNames,
    clearable = false,
    data,
    maxWidth,
    variant = 'default',
    width,
    ...props
}: SelectProps) => {
    return (
        <MantineSelect
            allowDeselect={allowDeselect || clearable}
            classNames={{
                description: styles.description,
                dropdown: styles.dropdown,
                input: clsx(styles.input, {
                    [styles.clearable]: clearable,
                }),
                label: styles.label,
                option: styles.option,
                root: styles.root,
                section: styles.section,
                ...classNames,
            }}
            clearable={clearable}
            clearButtonProps={{
                classNames: {
                    root: styles.clearButton,
                },
            }}
            spellCheck={false}
            style={{ maxWidth, width }}
            variant={variant}
            withCheckIcon={false}
            {...props}
            data={uniqueOptions(data)}
        />
    );
};
