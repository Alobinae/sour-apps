import { ReactNode, useEffect, useState } from 'react';

import { startAddressWatch } from '/@/renderer/auth/address-picker';
import { restoreSession, startVaultMirror } from '/@/renderer/auth/restore';

let restoring: null | Promise<void> = null;

const restoreOnce = () => {
    restoring ??= restoreSession().finally(() => {
        startVaultMirror();
        startAddressWatch();
    });
    return restoring;
};

// Shows the app once the login is back from the vault (restore.ts): a new address, a new shell or cleared
// website data no longer means signing in again. Never waits more than a couple of seconds.
export const RestoreGate = ({ children }: { children: ReactNode }) => {
    const [ready, setReady] = useState(false);

    useEffect(() => {
        let alive = true;
        restoreOnce().then(() => alive && setReady(true));
        return () => {
            alive = false;
        };
    }, []);

    return ready ? children : null;
};
