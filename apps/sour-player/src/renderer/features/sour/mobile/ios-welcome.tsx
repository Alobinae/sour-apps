import { closeAllModals } from '@mantine/modals';
import { useEffect, useState } from 'react';
import { create } from 'zustand';

import styles from './ios-welcome.module.css';

import { repickHermes } from '/@/renderer/auth/address-picker';
import { DEVICE_KEY, vault } from '/@/renderer/auth/vault';
import {
    useHermesUrl,
    useHermesVideoStore,
} from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { isIosApp, sourMedia } from '/@/renderer/features/sour/mobile/android';
import { useAuthStore } from '/@/renderer/store/auth.store';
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

// `done`: the welcome screen was passed in this start (a Hermes Music address emptied in Settings later on
// doesn't bring it back over the page); `changing`: Change address asked for it
const useGate = create<{ changing: boolean; done: boolean }>(() => ({
    changing: false,
    done: false,
}));

export const openIosWelcome = () => {
    closeAllModals();
    useGate.setState({ changing: true });
};

// 'first': the app has no Hermes Music address yet (only the welcome screen shows); 'change': over the app
export const useIosWelcome = (): 'change' | 'first' | null => {
    const url = useHermesUrl();
    const changing = useGate((s) => s.changing);
    const done = useGate((s) => s.done);
    if (!BUNDLED) return null;
    if (!url && !done) return 'first';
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

// ---- moving in from an app before 0.17 (once): its pages ran from Hermes Music's /app/, so its settings and
// login sit in that address's page storage. SourMedia.swift reads them out; this page takes them over when it
// has no login of its own, then starts again with them.

interface LegacyPage {
    items: Record<string, unknown>;
    origin: string;
}

const signedIn = (items: Record<string, unknown>) => {
    try {
        const auth = JSON.parse(String(items.store_authentication ?? ''));
        return !!auth?.state?.currentServer?.credential;
    } catch {
        return false;
    }
};

const moveIn = async (): Promise<boolean> => {
    const res = await sourMedia('legacyData').catch(() => null);
    const pages: LegacyPage[] = [];
    for (const page of Array.isArray(res?.pages) ? res.pages : []) {
        try {
            const items = JSON.parse(page.items);
            if (items && typeof items === 'object') pages.push({ items, origin: page.origin });
        } catch {
            // that page's storage couldn't be read
        }
    }
    if (!pages.length || useAuthStore.getState().currentServer) return false;
    const page = pages.find((p) => signedIn(p.items)) ?? pages[0];
    let count = 0;
    for (const [key, value] of Object.entries(page.items)) {
        if (typeof value !== 'string') continue;
        try {
            localStorage.setItem(key, value);
            count += 1;
        } catch {
            // storage full: the rest stays behind
        }
    }
    // this phone's name for Hermes Music stays the same (the vault's copy wins at the next start)
    const device = page.items['sour-device'];
    if (typeof device === 'string' && /^[\w-]{4,40}$/.test(device)) {
        await vault.set(DEVICE_KEY, device);
    }
    return count > 0;
};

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
// ios-v... release). One line at the top until it's closed, once per version. Nothing when Hermes Music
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

const newestBuild = async (hermes: string): Promise<string> => {
    // an older app shows Hermes Music's own page: same address, so the page can ask itself
    if (!BUNDLED && /^https?:$/.test(window.location.protocol)) {
        const res = await fetch(`${window.location.origin}/api/iphone.ipa?info=1`, {
            cache: 'no-store',
        });
        if (!res.ok) return '';
        const json = await res.json();
        return typeof json?.version === 'string' ? json.version : '';
    }
    if (!hermes) return '';
    const res = await sourMedia('newestApp', { hermes });
    return typeof res?.version === 'string' ? res.version : '';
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
    const [seen, setSeen] = useState(readSeen);

    useEffect(() => {
        if (!isIosApp() || CITRUS_BUILD) return undefined;
        let alive = true;
        const look = async () => {
            try {
                const [info, latest] = await Promise.all([sourMedia('info'), newestBuild(url)]);
                const mine = typeof info?.version === 'string' ? info.version : '';
                if (alive && latest && mine && isNewer(latest, mine)) setNewest(latest);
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

    if (!newest || newest === seen) return null;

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
                Sour Player {newest} for iPhone is out. Update it in SideStore.
            </span>
            <button aria-label="Close" className={styles.noticeClose} onClick={close} type="button">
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
