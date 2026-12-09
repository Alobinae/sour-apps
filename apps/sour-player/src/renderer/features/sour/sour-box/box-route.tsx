import clsx from 'clsx';
import { type ReactNode, useState } from 'react';

import styles from './box.module.css';

import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import {
    type BotState,
    type SourBox,
    useBoxAccess,
    useSourBox,
} from '/@/renderer/features/sour/sour-box/box-api';
import { BoxHero } from '/@/renderer/features/sour/sour-box/box-hero';
import { BoxSettings } from '/@/renderer/features/sour/sour-box/box-settings';
import { BoxTabs } from '/@/renderer/features/sour/sour-box/box-tabs';
import { Icon } from '/@/shared/components/icon/icon';

// Sour Box (0.17; the Discord Bot page before): music, ambience and sound effects in a Discord voice
// channel, for D&D nights. Hermes Music runs the bot. One column: what plays now (big), then Music,
// Sounds and Up next; the voice channel, volumes and the rest are in the settings drawer.

const SourBoxRoute = () => {
    const allowed = useBoxAccess();
    const box = useSourBox(allowed);
    const s = box.state;
    const [settings, setSettings] = useState(false);
    return (
        <NativeScrollArea>
            <div className={styles.page}>
                <Top box={box} onSettings={() => setSettings(true)} s={allowed ? s : undefined} />
                {!allowed ? (
                    <Note icon="lock" title="Sour Box is for admins and the people they allow">
                        Ask an admin to turn it on for you in Hermes Music &gt; Config &gt; Sour
                        Player accounts.
                    </Note>
                ) : !s ? (
                    <Note icon={box.error ? 'wifiOff' : 'hourglass'} title="Sour Box">
                        {box.error ? box.error.message : 'Asking Hermes Music...'}
                    </Note>
                ) : !s.configured ? (
                    <Note icon="bot" title="There's no Sour Box yet">
                        An admin sets it up once in Hermes Music &gt; Config &gt; Sour Box: make a
                        bot on Discord&apos;s developer page, paste its token there, then invite it
                        to your server.
                    </Note>
                ) : (
                    <>
                        <BoxHero box={box} s={s} />
                        <BoxTabs box={box} s={s} />
                        <BoxSettings
                            box={box}
                            onClose={() => setSettings(false)}
                            opened={settings}
                            s={s}
                        />
                    </>
                )}
            </div>
        </NativeScrollArea>
    );
};

export default SourBoxRoute;

const Note = ({
    children,
    icon,
    title,
}: {
    children: ReactNode;
    icon: 'bot' | 'hourglass' | 'lock' | 'wifiOff';
    title: string;
}) => (
    <section className={styles.join}>
        <div className={styles.joinHead}>
            <Icon icon={icon} size="xl" />
            <div>
                <h2 className={styles.sectionTitle}>{title}</h2>
                <span className={styles.sub}>{children}</span>
            </div>
        </div>
    </section>
);

// the strip at the top: the name, online or not, the voice channel, settings, and stop everything
const Top = ({ box, onSettings, s }: { box: SourBox; onSettings: () => void; s?: BotState }) => {
    const v = s?.voice;
    const people = v ? v.members.filter((m) => !m.bot).length : 0;
    const status = !s
        ? ''
        : !s.configured
          ? 'not set up yet'
          : s.installing
            ? 'getting ready...'
            : s.online
              ? s.fake
                  ? 'online (test mode)'
                  : 'online'
              : s.error
                ? 'offline'
                : 'starting...';
    return (
        <header className={styles.top}>
            <h1 className={styles.title}>Sour Box</h1>
            {s && (
                <span className={styles.status} title={s.error || undefined}>
                    <span className={clsx(styles.dot, s.online && styles.dotOn)} />
                    {status}
                </span>
            )}
            {s?.configured && (
                <div className={styles.topActions}>
                    <button
                        className={clsx(styles.chip, v && styles.chipOn)}
                        onClick={onSettings}
                        title="The voice channel"
                        type="button"
                    >
                        <Icon icon="volumeMax" />
                        {v
                            ? `In ${v.channelName || 'a voice channel'} · ${people} ${people === 1 ? 'person' : 'people'}`
                            : 'Not in a call'}
                    </button>
                    {v && (
                        <button
                            className={clsx(styles.chip, styles.danger)}
                            onClick={() => box.act('stopAll')}
                            title="Music, ambience and sound effects"
                            type="button"
                        >
                            <Icon icon="mediaStop" />
                            Stop everything
                        </button>
                    )}
                    <button
                        aria-label="Sour Box settings"
                        className={styles.round}
                        onClick={onSettings}
                        title="Settings"
                        type="button"
                    >
                        <Icon icon="settings" size="lg" />
                    </button>
                </div>
            )}
        </header>
    );
};
