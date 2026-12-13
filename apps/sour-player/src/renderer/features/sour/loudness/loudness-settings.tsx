import { useEffect } from 'react';

import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { isIphoneBrowser } from '/@/renderer/features/player/audio-player/ios-web-player';
import {
    type BoostDb,
    BOOSTS,
    checkLoudSupport,
    useLoudness,
} from '/@/renderer/features/sour/loudness/loudness';
import { useSettingsStore, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';

// Sour Player 0.17: the Even out and Boost choices (phone Now Playing > More, the phone settings, the computer's
// Playback settings)

export const LOUDNESS_HELP =
    "Makes quiet songs louder. Boost makes every song louder; very loud songs are held back so they don't crackle.";
export const LOUDNESS_NEEDS = 'Needs Hermes Music 3.19 or newer';

// On iPhones the louder songs are copies Hermes Music makes: without Hermes (or with an older one) the choices
// can't do anything, so they show greyed out. Elsewhere the player does it itself.
export const useLoudnessOff = () => {
    const hermes = useHermesUrl();
    const supported = useLoudness((s) => s.supported);
    const iphone = isIphoneBrowser();
    useEffect(() => {
        if (iphone && hermes) checkLoudSupport();
    }, [iphone, hermes]);
    return iphone && (!hermes || supported === false);
};

export const useLoudnessSettings = () => {
    const evenOut = useSettingsStore((s) => s.playback.evenOut ?? true);
    const boost = useSettingsStore((s) => (s.playback.boostDb ?? 0) as BoostDb);
    const { setSettings } = useSettingsStoreActions();
    return {
        boost,
        evenOut,
        setBoost: (boostDb: BoostDb) => setSettings({ playback: { boostDb } }),
        setEvenOut: (on: boolean) => setSettings({ playback: { evenOut: on } }),
    };
};

export const EvenOutSwitch = ({ label }: { label?: string }) => {
    const { evenOut, setEvenOut } = useLoudnessSettings();
    const off = useLoudnessOff();
    return (
        <Switch
            checked={evenOut && !off}
            disabled={off}
            label={label}
            onChange={(e) => setEvenOut(e.currentTarget.checked)}
        />
    );
};

export const BoostControl = () => {
    const { boost, setBoost } = useLoudnessSettings();
    const off = useLoudnessOff();
    return (
        <SegmentedControl
            data={BOOSTS.map((db) => ({ label: db ? `+${db}` : 'Off', value: String(db) }))}
            disabled={off}
            onChange={(v) => setBoost(Number(v) as BoostDb)}
            size="xs"
            value={String(off ? 0 : boost)}
        />
    );
};

// the two as rows (the phone settings)
export const LoudnessRows = () => {
    const off = useLoudnessOff();
    return (
        <Stack gap="xs">
            <EvenOutSwitch label="Even out quiet songs" />
            <div>
                <Text fw={500} size="sm">
                    Boost
                </Text>
                <BoostControl />
            </div>
            <Text isMuted size="xs">
                {off ? LOUDNESS_NEEDS : LOUDNESS_HELP}
            </Text>
        </Stack>
    );
};
