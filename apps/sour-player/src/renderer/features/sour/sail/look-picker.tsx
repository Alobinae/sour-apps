import clsx from 'clsx';
import isElectron from 'is-electron';

import styles from './look-picker.module.css';

import {
    type IconSet,
    type LookInfo,
    LOOKS,
    type SourUi,
} from '/@/renderer/features/sour/skins/look-kind';
import { useSourStore, useUi } from '/@/renderer/features/sour/store/sour.store';
import { useSettingsStoreActions, useZoomFactor } from '/@/renderer/store';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Text } from '/@/shared/components/text/text';

// Sour Studio > Layout: the app's look as cards, Sail first and big, the older looks below it.
export const LookPicker = () => {
    const ui = useUi();
    const setLook = useSourStore((s) => s.setLook);
    const pick = (id: SourUi) => setLook({ ui: id });
    const [sail, ...older] = LOOKS;
    return (
        <div className={styles.picker}>
            <LookCard big info={sail} on={ui === sail.id} onPick={pick} />
            <span className={styles.heading}>Older looks</span>
            <div className={styles.older}>
                {older.map((info) => (
                    <LookCard info={info} key={info.id} on={ui === info.id} onPick={pick} />
                ))}
            </div>
        </div>
    );
};

const LookCard = ({
    big,
    info,
    on,
    onPick,
}: {
    big?: boolean;
    info: LookInfo;
    on: boolean;
    onPick: (id: SourUi) => void;
}) => (
    <button
        aria-pressed={on}
        className={clsx(styles.card, big && styles.big, on && styles.on)}
        onClick={() => onPick(info.id)}
        type="button"
    >
        <Sketch kind={info.sketch} />
        <span className={styles.text}>
            <span className={styles.name}>
                {info.name}
                <span className={styles.version}>{info.version}</span>
                {on && <span className={styles.using}>in use</span>}
            </span>
            <span className={styles.note}>{info.note}</span>
        </span>
    </button>
);

// a little drawing of each look's shape (no pictures to load)
const Sketch = ({ kind }: { kind: LookInfo['sketch'] }) => {
    if (kind === 'sail') {
        return (
            <span aria-hidden className={clsx(styles.sketch, styles.sail)}>
                <span className={styles.mast}>
                    <i className={styles.dot} />
                    <i className={styles.pill} />
                    <i className={styles.pill} />
                    <i className={styles.pill} />
                </span>
                <span className={styles.cards}>
                    <i />
                    <i />
                    <i />
                    <i />
                </span>
                <span className={styles.deck}>
                    <i className={styles.dot} />
                    <i className={styles.play} />
                </span>
            </span>
        );
    }
    return (
        <span aria-hidden className={clsx(styles.sketch, styles[kind])}>
            <span className={styles.side} />
            <span className={styles.page}>
                <i />
                <i />
                <i />
            </span>
            <span className={styles.bar} />
        </span>
    );
};

// which drawings the app's icons use
export const IconSetPicker = () => {
    const iconSet = useSourStore((s) => s.look.iconSet) ?? 'auto';
    const setLook = useSourStore((s) => s.setLook);
    return (
        <div className={styles.icons}>
            <Text fw={600} size="sm">
                Icon drawings
            </Text>
            <SegmentedControl
                data={[
                    { label: 'Automatic', value: 'auto' },
                    { label: 'Pixel', value: 'pixel' },
                    { label: 'Line', value: 'line' },
                ]}
                onChange={(v) => setLook({ iconSet: v as IconSet })}
                value={iconSet}
            />
            <Text isMuted size="xs">
                Automatic: little pixel drawings in Sail, thin lines in the older looks.
            </Text>
        </div>
    );
};

// (0.17) how big everything is drawn, in the desktop app (the same setting as Settings > Zoom). Handy on big
// or very sharp screens; the big-screen hint (big-screen-hint.tsx) points here.
export const APP_SIZES = [90, 100, 110, 125, 150];

export const setAppSize = (
    size: number,
    setSettings: ReturnType<typeof useSettingsStoreActions>['setSettings'],
) => {
    setSettings({ general: { zoomFactor: size } });
    window.api?.localSettings?.setZoomFactor(size);
};

export const AppSizePicker = () => {
    const zoom = useZoomFactor();
    const { setSettings } = useSettingsStoreActions();
    if (!isElectron() || !window.api?.localSettings?.setZoomFactor) return null;
    const known = APP_SIZES.includes(zoom);
    return (
        <div className={styles.icons}>
            <Text fw={600} size="sm">
                App size
            </Text>
            <SegmentedControl
                data={[
                    ...APP_SIZES.map((size) => ({ label: `${size}%`, value: String(size) })),
                    // a size set in Settings that isn't one of these
                    ...(known ? [] : [{ label: `${zoom}%`, value: String(zoom) }]),
                ]}
                onChange={(v) => setAppSize(Number(v), setSettings)}
                value={String(zoom)}
            />
            <Text isMuted size="xs">
                Makes everything bigger or smaller. 125% or 150% suits big or very sharp screens.
            </Text>
        </div>
    );
};
