import clsx from 'clsx';
import { type ComponentProps, useState } from 'react';

import styles from './box.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem } from '/@/shared/types/domain-types';

export interface BoxArtItem {
    albumId?: string;
    art?: string;
    imageId?: string;
}

type IconName = ComponentProps<typeof Icon>['icon'];

// A song's cover on the Sour Box page: Navidrome's own picture when Sour Player sent the song (it has its
// ids), else Hermes Music's (/api/discord-bot/art, Hermes Music for Sour Player 0.17), else an icon - also
// when a picture doesn't load (an older Hermes Music has no covers).
export const BoxArt = ({
    className,
    icon = 'itemSong',
    item,
}: {
    className?: string;
    icon?: IconName;
    item?: BoxArtItem | null;
}) => {
    const hermes = useHermesUrl();
    const navidrome = useItemImageUrl({
        id: item?.imageId || item?.albumId || undefined,
        itemType: item?.imageId ? LibraryItem.SONG : LibraryItem.ALBUM,
        type: 'itemCard',
    });
    const own = item?.art
        ? /^https?:\/\//.test(item.art)
            ? item.art
            : `${hermes}${item.art}`
        : '';
    const [bad, setBad] = useState<string[]>([]);
    const src = [navidrome, own].find((u) => !!u && !bad.includes(u));
    return (
        <div className={clsx(styles.art, className)}>
            {src ? (
                <img
                    alt=""
                    draggable={false}
                    key={src}
                    loading="lazy"
                    onError={() => setBad((b) => [...b, src])}
                    src={src}
                />
            ) : (
                <Icon icon={icon} size="lg" />
            )}
        </div>
    );
};

// the address of the cover BoxArt would show first, for a blurred backdrop behind it (no Navidrome ids: Hermes's)
export const useBoxArtUrl = (item?: BoxArtItem | null) => {
    const hermes = useHermesUrl();
    const navidrome = useItemImageUrl({
        id: item?.imageId || item?.albumId || undefined,
        itemType: item?.imageId ? LibraryItem.SONG : LibraryItem.ALBUM,
        type: 'itemCard',
    });
    if (navidrome) return navidrome;
    if (!item?.art) return '';
    return /^https?:\/\//.test(item.art) ? item.art : `${hermes}${item.art}`;
};
