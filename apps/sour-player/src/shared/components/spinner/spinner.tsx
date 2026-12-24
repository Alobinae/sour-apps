import { Center } from '@mantine/core';
import { memo } from 'react';
import { IconBaseProps } from 'react-icons';

import styles from './spinner.module.css';

import { Icon, IconColor } from '/@/shared/components/icon/icon';

interface SpinnerProps extends IconBaseProps {
    color?: IconColor | string;
    container?: boolean;
}

// a small inline loading mark (counts that are still coming), through <Icon> like every other drawing
export const SpinnerIcon = () => <Icon animate="spin" icon="spinner" size="1em" />;

const _Spinner = ({ size = 'xl', ...props }: SpinnerProps) => {
    if (props.container) {
        return (
            <Center className={styles.container}>
                <Icon
                    className={styles.icon}
                    color={props.color as IconColor}
                    icon="spinner"
                    size={size}
                />
            </Center>
        );
    }

    return (
        <Icon className={styles.icon} color={props.color as IconColor} icon="spinner" size={size} />
    );
};

_Spinner.displayName = 'Spinner';

export const Spinner = memo(_Spinner);
