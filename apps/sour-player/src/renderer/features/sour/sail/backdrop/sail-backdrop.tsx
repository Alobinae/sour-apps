import clsx from 'clsx';
import { type CSSProperties, useEffect, useRef, useState } from 'react';

import styles from './sail-backdrop.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import {
    loadBackdropPicture,
    type SailBackdropKind,
    useBackdropPicture,
    useSailBackdrop,
    useSailBackdropDim,
} from '/@/renderer/features/sour/sail/backdrop/backdrop-store';
import { usePlayerSong } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';

// The cover of what's playing, 16 by 16 pixels, stretched over the window: its colours as a soft glow that
// costs nothing to draw (the Sour Stage does the same; a canvas can show a picture from the music server even
// when it can't read its pixels). A new cover blends in over the old one. No cover: nothing shows, and the
// Glow fields beside it do.
const GLOW_PX = 16;
const CoverGlow = () => {
    const song = usePlayerSong();
    const radio = useIsRadioActive();
    const { currentStationArt } = useRadioPlayer();
    const cover = useItemImageUrl({
        id: (radio ? currentStationArt?.imageId : song?.imageId) || undefined,
        imageUrl: radio ? currentStationArt?.imageUrl : undefined,
        itemType: radio ? LibraryItem.RADIO_STATION : LibraryItem.SONG,
        type: 'table',
    });
    const ref = useRef<HTMLCanvasElement>(null);
    const [shown, setShown] = useState(false);
    useEffect(() => {
        if (!cover) {
            setShown(false);
            return undefined;
        }
        const img = new Image();
        let frame = 0;
        img.onload = () => {
            const ctx = ref.current?.getContext('2d');
            if (!ctx) return;
            setShown(true);
            // a little more colour than the cover has: pale covers would wash out to grey (where the
            // canvas can't do this the cover's own colours show)
            ctx.filter = 'saturate(1.5)';
            let step = 0;
            const blend = () => {
                step += 1;
                ctx.globalAlpha = step >= 24 ? 1 : 0.14;
                ctx.drawImage(img, 0, 0, GLOW_PX, GLOW_PX);
                if (step < 24) frame = requestAnimationFrame(blend);
            };
            blend();
        };
        img.onerror = () => setShown(false);
        img.src = cover;
        return () => {
            img.onload = null;
            img.onerror = null;
            cancelAnimationFrame(frame);
        };
    }, [cover]);
    return (
        <span className={styles.cover} data-shown={shown ? '' : undefined}>
            <canvas
                className={clsx(styles.coverGlow, 'sour-deco')}
                height={GLOW_PX}
                ref={ref}
                width={GLOW_PX}
            />
        </span>
    );
};

// One background, drawn to fill its box. The window's layer and the small tiles in Sour Studio > Customize
// both use it, so a tile shows exactly what you get.
export const BackdropArt = ({
    dim,
    kind,
    picture,
}: {
    dim: number;
    kind: SailBackdropKind;
    picture: null | string;
}) => {
    // "Your picture" without a picture (not chosen yet, or the setup came from a friend) is Glow
    const shown = kind === 'picture' && !picture ? 'glow' : kind;
    if (shown === 'plain') return null;
    return (
        <span className={styles.art} data-kind={shown} key={shown}>
            {shown === 'playing' && <CoverGlow />}
            {(shown === 'glow' || shown === 'playing') && (
                <>
                    <i className={clsx(styles.field, styles.fieldA, 'sour-deco')} />
                    <i className={clsx(styles.field, styles.fieldB, 'sour-deco')} />
                    <i className={clsx(styles.field, styles.fieldC, 'sour-deco')} />
                </>
            )}
            {shown === 'tide' && (
                <>
                    <i className={clsx(styles.wave, styles.waveA, 'sour-deco')} />
                    <i className={clsx(styles.wave, styles.waveB, 'sour-deco')} />
                    <i className={clsx(styles.wave, styles.waveC, 'sour-deco')} />
                </>
            )}
            {shown === 'dots' && <i className={styles.dots} />}
            {shown === 'dusk' && <i className={styles.dusk} />}
            {shown === 'picture' && picture && (
                <i
                    className={styles.picture}
                    style={
                        {
                            '--bd-dim': String(dim / 100),
                            backgroundImage: `url("${picture}")`,
                        } as CSSProperties
                    }
                />
            )}
        </span>
    );
};

// (0.17) Sail's app background: one layer behind the mast, the pages, the deck and the drawers, mounted once
// in the Sail layout (computers) and once in the phone layout. It takes no clicks, is hidden from screen
// readers, and is its own paint box (contain: strict), so its slow drift never repaints the page above it.
export const SailBackdrop = ({ phone = false }: { phone?: boolean }) => {
    const kind = useSailBackdrop();
    const dim = useSailBackdropDim();
    const picture = useBackdropPicture();
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        loadBackdropPicture();
    }, []);

    // nothing drifts while the window is hidden
    useEffect(() => {
        const sync = () => ref.current?.toggleAttribute('data-paused', document.hidden);
        sync();
        document.addEventListener('visibilitychange', sync);
        return () => document.removeEventListener('visibilitychange', sync);
    }, [kind]);

    // the layout's CSS knows a background is there (html[data-sail-backdrop="glow"] ...)
    useEffect(() => {
        if (kind === 'plain') return undefined;
        document.documentElement.dataset.sailBackdrop = kind;
        return () => {
            delete document.documentElement.dataset.sailBackdrop;
        };
    }, [kind]);

    if (kind === 'plain') return null;
    return (
        <div
            aria-hidden
            className={clsx(styles.backdrop, phone ? styles.phone : styles.live)}
            id="sail-backdrop"
            ref={ref}
        >
            <BackdropArt dim={dim} kind={kind} picture={picture} />
        </div>
    );
};
