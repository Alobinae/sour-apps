import { type CSSProperties } from 'react';

import styles from './shop-page.module.css';

import { type AppIconSelection, Icon } from '/@/shared/components/icon/icon';
import { useIconStyle } from '/@/shared/components/icon/icon-style';
import { pixelIcon } from '/@/shared/components/icon/pixel-icons';

// An icon that uses a drawing from the pixel set by its own name while the pixel set is on (Sail), and the
// line icon otherwise. (Once the Sail shell is in, <Icon icon={...} pixel={...}> does the same.)
export const SailIcon = ({
    icon,
    pixel,
    size = 18,
}: {
    icon: AppIconSelection;
    pixel: string;
    size?: number;
}) => {
    const drawing = useIconStyle() === 'pixel' ? pixelIcon(pixel) : undefined;
    if (!drawing) return <Icon icon={icon} size={size} />;
    return (
        <span
            aria-hidden
            className={styles.pixelIcon}
            style={
                {
                    '--pixel-icon': `url("${drawing}")`,
                    height: size,
                    width: size,
                } as CSSProperties
            }
        />
    );
};
