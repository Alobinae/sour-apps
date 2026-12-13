import { closeAllModals } from '@mantine/modals';
import { useEffect, useState } from 'react';
import { create } from 'zustand';

import styles from './ios-welcome.module.css';

import { repickHermes } from '/@/renderer/auth/address-picker';
import {
    useHermesUrl,
    useHermesVideoStore,
} from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { isIosApp, sourMedia } from '/@/renderer/features/sour/mobile/android';
import { moveIn } from '/@/renderer/features/sour/mobile/ios-move-in';
import { CITRUS_BUILD } from '/@/shared/citrus';
import { Button } from '/@/shared/components/button/button';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';

// The iPhone app (0.17 on) carries its own Sour Player: the web build inside the .ipa, run from
// capacitor://localhost. It talks to Hermes Music and the music server over the network, like the computer app
// (plain http works from there: Info.plist only has NSAllowsArbitraryLoads). Before 0.17 the app moved on to
// Hermes Music's /app/ page instead, and web fixes came with Hermes; now they come with a new app build, so a
// line says when SideStore has a newer one (IosUpdateNotice).
//
// First start: the welcome screen asks for the Hermes Music address, checks it answers (SourMedia.swift's
// setServer, which also keeps it on the phone), then the app starts. After that the app always starts at once,
// Hermes Music reachable or not: the app's usual "can't reach" states show, and Phone settings > Change
// address (IosAddressSetting) opens this screen again over the app.

// this page is the one inside the app (and not an older app showing Hermes Music's /app/ page)
export const isIosBundled = () =>
    typeof window !== 'undefined' && isIosApp() && window.location.protocol === 'capacitor:';

const BUNDLED = isIosBundled();

interface Saved {
    known?: string[];
    legacy?: boolean;
    url?: string;
}

// `done`: this start has had a Hermes Music address (kept from before, put back from the vault by RestoreGate,
// or the welcome screen passed). From then on an address emptied in Settings (Music videos has a box for it)
// never brings the welcome screen back: that would take the whole app away mid-song. `changing`: Change
// address asked for the screen.
const useGate = create<{ changing: boolean; done: boolean }>(() => ({
    changing: false,
    done: BUNDLED && !!useHermesVideoStore.getState().url,
}));

if (BUNDLED) {
    useHermesVideoStore.subscribe((state) => {
        if (state.url && !useGate.getState().done) useGate.setState({ done: true });
    });
}

export const openIosWelcome = () => {
    closeAllModals();
    useGate.setState({ changing: true });
};

// 'first': the app has no Hermes Music address yet (only the welcome screen shows); 'change': over the app.
// Only yes/no answers are read from the stores, so typing an address elsewhere doesn't redraw the app around
// it (and nothing at all outside the iPhone app).
export const useIosWelcome = (): 'change' | 'first' | null => {
    const first = useHermesVideoStore((s) => BUNDLED && !s.url);
    const blocked = useGate((s) => !s.done);
    const changing = useGate((s) => BUNDLED && s.changing);
    if (first && blocked) return 'first';
    return changing ? 'change' : null;
};

const shown = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/+$/, '');

// Hermes Music's address is the one in use from now on. A different Hermes Music (its id says so) starts a new
// list of addresses, so the address picker never mixes the two.
const takeAddress = (url: string, id?: string) => {
    const hermes = useHermesVideoStore.getState();
    if (id && hermes.id && id !== hermes.id) {
        useHermesVideoStore.setState({ id, url: '', urls: [] });
    }
    useHermesVideoStore.getState().actions.setUrl(url);
    useGate.setState({ changing: false, done: true });
    repickHermes(true).catch(() => undefined);
};

// ---- moving in from an app before 0.17 (once): ios-move-in.ts

// ---- the welcome screen

export const IosWelcome = ({ mode }: { mode: 'change' | 'first' }) => {
    const current = useHermesUrl();
    const [address, setAddress] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [errorCode, setErrorCode] = useState('');
    // undefined while the phone is asked what it has kept (nothing shows meanwhile)
    const [saved, setSaved] = useState<Saved | undefined>(undefined);

    useEffect(() => {
        let alive = true;
        const look = async () => {
            const s: null | Saved = await sourMedia('savedServer').catch(() => null);
            if (!alive) return;
            if (mode === 'first' && s?.legacy && (await moveIn())) {
                window.location.reload();
                return;
            }
            // the address kept on the phone (this page's own storage was cleared, or an older app's): start
            if (mode === 'first' && s?.url) {
                takeAddress(s.url);
                return;
            }
            setSaved(s ?? {});
        };
        look();
        return () => {
            alive = false;
        };
    }, [mode]);

    const connect = async (url: string) => {
        if (!url.trim() || busy) return;
        setBusy(true);
        setError('');
        setErrorCode('');
        try {
            const res = await sourMedia('setServer', { url: url.trim() });
            if (!res?.url) throw new Error("Couldn't reach Hermes Music there.");
            takeAddress(res.url, typeof res.id === 'string' ? res.id : undefined);
        } catch (e) {
            setError((e as Error).message);
            setErrorCode(String((e as { code?: string }).code || ''));
            setBusy(false);
        }
    };

    if (saved === undefined) return <div className={styles.screen} />;

    const others = (saved.known ?? []).filter((k) => shown(k) !== shown(current)).slice(0, 3);

    return (
        <div className={styles.screen}>
            <div className={styles.card}>
                <img alt="" className={styles.icon} src="./assets/512x512.png" />
                {mode === 'first' ? (
                    <>
                        <h1 className={styles.title}>Sour Player</h1>
                        <p className={styles.lead}>Your music, from Hermes Music.</p>
                    </>
                ) : (
                    <>
                        <h1 className={styles.titleSmall}>Hermes Music address</h1>
                        <p className={styles.lead}>
                            {current ? `Now: ${shown(current)}` : 'None yet'}
                        </p>
                    </>
                )}
                <label className={styles.label} htmlFor="sour-hermes">
                    Hermes Music address
                </label>
                <input
                    autoCapitalize="off"
                    autoComplete="url"
                    autoCorrect="off"
                    className={styles.input}
                    id="sour-hermes"
                    inputMode="url"
                    onChange={(e) => setAddress(e.currentTarget.value)}
                    onKeyDown={(e) => e.key === 'Enter' && connect(address)}
                    placeholder="umbrel.local:3340"
                    value={address}
                />
                <p className={styles.hint}>
                    The address of your Hermes Music page: umbrel.local:3340 or the Umbrel&#39;s IP
                    with :3340 at home. Your Umbrel&#39;s Tailscale address (100.x.x.x:3340) works
                    at home and away while Tailscale is on.
                </p>
                {error && <p className={styles.error}>{error}</p>}
                <button
                    className={styles.button}
                    disabled={busy || !address.trim()}
                    onClick={() => connect(address)}
                    type="button"
                >
                    {busy ? 'Connecting...' : 'Connect'}
                </button>
                {errorCode === 'local' && (
                    <button
                        className={styles.secondary}
                        onClick={() => sourMedia('openSettings').catch(() => undefined)}
                        type="button"
                    >
                        Open Settings
                    </button>
                )}
                {others.map((k) => (
                    <button
                        className={styles.secondary}
                        disabled={busy}
                        key={k}
                        onClick={() => connect(k)}
                        type="button"
                    >
                        Use {shown(k)}
                    </button>
                ))}
                {mode === 'change' && (
                    <button
                        className={styles.secondary}
                        disabled={busy}
                        onClick={() => useGate.setState({ changing: false })}
                        type="button"
                    >
                        {current ? `Keep ${shown(current)}` : 'Back'}
                    </button>
                )}
            </div>
        </div>
    );
};

// ---- Phone settings: which Hermes Music this app uses, and a way to pick another. In an older app (the page
// comes from Hermes Music) Change address goes back to that app's own welcome screen.
export const IosAddressSetting = () => {
    const url = useHermesUrl();
    if (!isIosApp()) return null;
    const bundled = BUNDLED;
    if (!bundled && !/^https?:$/.test(window.location.protocol)) return null;
    return (
        <div>
            <Text fw={500} size="sm">
                Hermes Music address
            </Text>
            <Text isMuted size="xs">
                {bundled
                    ? `${url ? shown(url) : 'None yet'}. Your music server sign-in stays as it is.`
                    : `${window.location.host}. Another address means signing in to your music server again there.`}
            </Text>
            <Button
                mt="xs"
                onClick={() =>
                    bundled
                        ? openIosWelcome()
                        : sourMedia('setServer', { url: '' }).catch(() => undefined)
                }
                size="xs"
                variant="default"
            >
                Change address
            </Button>
        </div>
    );
};

// ---- a newer iPhone build: Hermes Music 3.17.3+ knows the newest one (/api/iphone.ipa?info=1, the newest
// ios-v... release). One line above the mini player and tab bar until it's closed, once per version. Nothing when Hermes Music
// doesn't say (older Hermes Music, can't reach it).

const SEEN = 'sour-ios-update-seen';

const versionParts = (v: string) => (v.match(/\d+/g) || []).map(Number);

const isNewer = (a: string, b: string) => {
    const x = versionParts(a);
    const y = versionParts(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    }
    return false;
};

// (Hermes Music 3.19 answers with the version this person may have: a brand-new line goes to admins first, and
// `early` then says it isn't in the SideStore source yet, which lists it from its Saturday on)
const newestBuild = async (hermes: string): Promise<{ early: boolean; version: string }> => {
    const none = { early: false, version: '' };
    // an older app shows Hermes Music's own page: same address, so the page can ask itself (with the admins'
    // sour_early cookie)
    if (!BUNDLED && /^https?:$/.test(window.location.protocol)) {
        const res = await fetch(`${window.location.origin}/api/iphone.ipa?info=1`, {
            cache: 'no-store',
            credentials: 'same-origin',
        });
        if (!res.ok) return none;
        const json = await res.json();
        return typeof json?.version === 'string'
            ? { early: json.early === true, version: json.version }
            : none;
    }
    if (!hermes) return none;
    const res = await sourMedia('newestApp', { hermes });
    return typeof res?.version === 'string' ? { early: false, version: res.version } : none;
};

const readSeen = () => {
    try {
        return localStorage.getItem(SEEN) || '';
    } catch {
        return '';
    }
};

export const IosUpdateNotice = () => {
    const url = useHermesUrl();
    const [newest, setNewest] = useState('');
    const [early, setEarly] = useState(false);
    const [seen, setSeen] = useState(readSeen);

    useEffect(() => {
        if (!isIosApp() || CITRUS_BUILD) return undefined;
        let alive = true;
        const look = async () => {
            try {
                const [info, latest] = await Promise.all([sourMedia('info'), newestBuild(url)]);
                const mine = typeof info?.version === 'string' ? info.version : '';
                if (alive && latest.version && mine && isNewer(latest.version, mine)) {
                    setNewest(latest.version);
                    setEarly(latest.early);
                }
            } catch {
                // no answer: no line
            }
        };
        // a moment after the start, then a few times a day
        const first = window.setTimeout(look, 6000);
        const timer = window.setInterval(look, 6 * 60 * 60 * 1000);
        return () => {
            alive = false;
            window.clearTimeout(first);
            window.clearInterval(timer);
        };
    }, [url]);

    // while the line shows, the holiday greeting (same height on phones) moves up above it
    const showing = !!newest && newest !== seen;
    useEffect(() => {
        if (!showing) return undefined;
        document.documentElement.classList.add('sour-ios-notice');
        return () => document.documentElement.classList.remove('sour-ios-notice');
    }, [showing]);

    if (!showing) return null;

    const close = () => {
        try {
            localStorage.setItem(SEEN, newest);
        } catch {
            // closed for this start only
        }
        setSeen(newest);
    };

    return (
        <div className={styles.notice} role="status">
            <span className={styles.noticeText}>
                {early
                    ? `Sour Player ${newest} is out early for admins: get it on your Hermes Music page`
                    : `Sour Player ${newest} is out: update in SideStore`}
            </span>
            {/* (closed as the finger lifts, too: a tap iOS takes for the end of a scroll gives no click) */}
            <button
                aria-label="Close"
                className={styles.noticeClose}
                onClick={close}
                onPointerUp={(event) => {
                    if (event.pointerType !== 'mouse') close();
                }}
                type="button"
            >
                <Icon icon="x" size={14} />
            </button>
        </div>
    );
};

// mounted once in the app: the welcome screen over the app (Change address) and the newer-build line
export const IosExtras = () => {
    const mode = useIosWelcome();
    return (
        <>
            {mode === 'change' && <IosWelcome mode="change" />}
            <IosUpdateNotice />
        </>
    );
};
