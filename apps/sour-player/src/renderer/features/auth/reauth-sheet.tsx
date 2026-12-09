import { FormEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';

import { LoginError, signInAgain, useReauthStore } from '/@/renderer/auth/relogin';
import { signOut } from '/@/renderer/auth/sign-out';
import { canKeepPassword } from '/@/renderer/auth/vault';
import styles from '/@/renderer/features/auth/auth-sail.module.css';
import { queryClient } from '/@/renderer/lib/react-query';
import { AppRoute } from '/@/renderer/router/routes';
import { useAuthStore } from '/@/renderer/store/auth.store';
import { Icon } from '/@/shared/components/icon/icon';
import { ServerListItemWithCredential } from '/@/shared/types/domain-types';

const hostOf = (url: string) => url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');

// Asks for the music server password over the page you're on, when the app can't sign in again by itself
// (no saved password, or the saved one was changed). Nothing behind it is lost: the queue keeps playing and
// you stay on the same page. Mounted once in AppOutlet and once on the server list screen.
export const ReauthSheet = () => {
    const serverId = useReauthStore((state) => state.serverId);
    const server = useAuthStore((state) => (serverId ? state.serverList[serverId] : undefined));

    if (!serverId || !server || typeof document === 'undefined') return null;
    return createPortal(<Sheet key={server.id} server={server} />, document.body);
};

const Sheet = ({ server }: { server: ServerListItemWithCredential }) => {
    const navigate = useNavigate();
    const reason = useReauthStore((state) => state.reason);
    const makeCurrent = useReauthStore((state) => state.makeCurrent);
    const close = useReauthStore((state) => state.close);
    const [password, setPassword] = useState('');
    const [visible, setVisible] = useState(false);
    const [keep, setKeep] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const keepShown = canKeepPassword();

    useEffect(() => {
        inputRef.current?.focus();
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') close();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [close]);

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        if (!password || busy) return;
        setBusy(true);
        setError('');
        try {
            await signInAgain(server.id, password, keepShown && keep);
            const fresh = useAuthStore.getState().serverList[server.id];
            if (makeCurrent && fresh) {
                useAuthStore.getState().actions.setCurrentServer(fresh);
                navigate(AppRoute.HOME);
            }
            close(false);
            queryClient.invalidateQueries();
        } catch (err) {
            const kind = err instanceof LoginError ? err.kind : 'unreachable';
            setError(
                kind === 'wrong-password'
                    ? "That password didn't work. Check it and try again."
                    : kind === 'rate-limited'
                      ? 'Too many tries in a row. Wait a few seconds, then try again.'
                      : `Can't reach ${hostOf(server.url)} right now. Check that you're on your home Wi-Fi or that Tailscale is on, then try again.`,
            );
            setBusy(false);
            inputRef.current?.focus();
        }
    };

    const switchAccount = async () => {
        close(false);
        await signOut(server.id);
        navigate(AppRoute.ACTION_REQUIRED);
    };

    const changed = reason === 'wrong-password';

    return (
        <div className={`${styles.tokens} ${styles.backdrop}`} role="presentation">
            <form
                aria-labelledby="sour-reauth-title"
                aria-modal="true"
                className={styles.sheet}
                onSubmit={submit}
                role="dialog"
            >
                <div className={styles.badge}>
                    <Icon icon="lock" size="lg" />
                </div>
                <div>
                    <h2 className={styles.title} id="sour-reauth-title">
                        {changed ? 'Your password changed' : 'Sign in again'}
                    </h2>
                    <p className={styles.text}>
                        {changed
                            ? 'The password saved on this device stopped working. Type the new one and you are back where you were.'
                            : 'Your music server wants your password again. Everything else stays as it is.'}
                    </p>
                </div>
                <div className={styles.who}>
                    <span aria-hidden className={styles.initial}>
                        {(server.username || '?').slice(0, 1)}
                    </span>
                    <div style={{ minWidth: 0 }}>
                        <div className={styles.whoName}>{server.username}</div>
                        <div className={styles.whoWhere}>
                            {server.name} · {hostOf(server.url)}
                        </div>
                    </div>
                </div>
                <div className={styles.field}>
                    <input
                        aria-label="Password"
                        autoComplete="current-password"
                        className={styles.input}
                        onChange={(e) => setPassword(e.currentTarget.value)}
                        placeholder="Password"
                        ref={inputRef}
                        type={visible ? 'text' : 'password'}
                        value={password}
                    />
                    <button
                        aria-label={visible ? 'Hide password' : 'Show password'}
                        className={styles.eye}
                        onClick={() => setVisible((v) => !v)}
                        type="button"
                    >
                        <Icon icon={visible ? 'visibilityOff' : 'visibility'} />
                    </button>
                </div>
                {keepShown && (
                    <label className={styles.keep}>
                        <input
                            checked={keep}
                            onChange={(e) => setKeep(e.currentTarget.checked)}
                            type="checkbox"
                        />
                        Keep me signed in
                    </label>
                )}
                {error && (
                    <p className={styles.error} role="alert">
                        {error}
                    </p>
                )}
                <div className={styles.actions}>
                    <button className={styles.secondary} onClick={() => close()} type="button">
                        Not now
                    </button>
                    <button className={styles.primary} disabled={!password || busy} type="submit">
                        {busy ? <Icon animate="spin" icon="spinner" /> : <Icon icon="signIn" />}
                        Sign in
                    </button>
                </div>
                <button className={styles.link} onClick={switchAccount} type="button">
                    Use another account
                </button>
            </form>
        </div>
    );
};
