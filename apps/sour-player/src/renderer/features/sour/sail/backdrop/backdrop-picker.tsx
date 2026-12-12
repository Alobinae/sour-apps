import { useRef } from 'react';

import styles from './sail-backdrop.module.css';

import {
    BACKDROP_DIM_MAX,
    BACKDROP_DIM_MIN,
    pictureFromFile,
    SAIL_BACKDROPS,
    type SailBackdropKind,
    setBackdropPicture,
    setSailBackdrop,
    useBackdropPicture,
    useSailBackdrop,
    useSailBackdropDim,
} from '/@/renderer/features/sour/sail/backdrop/backdrop-store';
import { BackdropArt } from '/@/renderer/features/sour/sail/backdrop/sail-backdrop';
import { Button } from '/@/shared/components/button/button';
import { Icon } from '/@/shared/components/icon/icon';
import { Slider } from '/@/shared/components/slider/slider';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

// (0.17) Sour Studio > Customize: what sits behind the whole app in the Sail look. Each tile draws its
// background small; the chosen one has the accent ring. "Your picture" adds its picture and how much of the
// page colour lies over it.
export const BackdropPicker = () => {
    const kind = useSailBackdrop();
    const dim = useSailBackdropDim();
    const picture = useBackdropPicture();
    const file = useRef<HTMLInputElement>(null);

    const choose = (id: SailBackdropKind) => {
        setSailBackdrop({ backdrop: id });
        // "Your picture" needs one
        if (id === 'picture' && !picture) file.current?.click();
    };

    return (
        <Stack gap={8}>
            <Stack gap={2}>
                <Text fw={600} size="sm">
                    App background
                </Text>
                <Text isMuted size="xs">
                    What sits behind every page. It follows your colours.
                </Text>
            </Stack>
            <div aria-label="App background" className={styles.tiles} role="radiogroup">
                {SAIL_BACKDROPS.map((b) => (
                    <button
                        aria-checked={kind === b.id}
                        className={styles.tile}
                        key={b.id}
                        onClick={() => choose(b.id)}
                        role="radio"
                        type="button"
                    >
                        <span className={styles.tileArt}>
                            {b.id === 'picture' && !picture ? (
                                <span className={styles.tileEmpty}>
                                    <Icon icon="image" size="lg" />
                                </span>
                            ) : (
                                <BackdropArt dim={dim} kind={b.id} picture={picture} />
                            )}
                        </span>
                        <span className={styles.tileName}>{b.label}</span>
                    </button>
                ))}
            </div>
            {kind === 'picture' && (
                <div className={styles.pictureRow}>
                    <Button onClick={() => file.current?.click()} size="xs" variant="default">
                        {picture ? 'Change picture' : 'Pick a picture'}
                    </Button>
                    {picture && (
                        <Button
                            onClick={() => {
                                setBackdropPicture(null).catch(() => {});
                                setSailBackdrop({ backdrop: 'glow' });
                            }}
                            size="xs"
                            variant="subtle"
                        >
                            Remove
                        </Button>
                    )}
                    {picture && (
                        <Slider
                            aria-label="How much the picture is dimmed"
                            className={styles.dim}
                            label={(v) => `${v}% dimmed`}
                            max={BACKDROP_DIM_MAX}
                            min={BACKDROP_DIM_MIN}
                            onChange={(v) => setSailBackdrop({ backdropDim: v })}
                            value={dim}
                        />
                    )}
                </div>
            )}
            <input
                accept="image/*"
                hidden
                onChange={(e) => {
                    const input = e.currentTarget;
                    const f = input.files?.[0];
                    // the same file can be picked again later
                    input.value = '';
                    if (!f) return;
                    pictureFromFile(f)
                        .then(setBackdropPicture)
                        .catch(() => toast.error({ message: "Couldn't keep that picture" }));
                }}
                ref={file}
                type="file"
            />
        </Stack>
    );
};
