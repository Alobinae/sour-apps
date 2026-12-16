import { useEffect } from 'react';

import { keptSourLookToSail } from '/@/renderer/features/sour/skins/citrus-mode';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { CITRUS } from '/@/shared/citrus';
import { toast } from '/@/shared/components/toast/toast';

// Once per device, the first time 0.17 starts: everyone moves to Sail (whatever look they had, Classic
// too). Citrus Player keeps its plain look (and can pick Sail in Sour Studio > Layout); the Sour Player
// look it remembers for switching back moves to Sail. New installs start on Sail anyway, so only people
// who used an older version get the note. Replaces the 0.13 move to Bubble, which turned any look but
// Classic into Bubble on a fresh install.
export const LookMigration = () => {
    useEffect(() => {
        const { celebrated = [], look, set } = useSourStore.getState();
        if (celebrated.includes('0.17')) return;
        const returning = celebrated.length > 0;
        const move = !CITRUS && look.ui !== 'sail';
        set({
            celebrated: [...new Set(['0.10', '0.13', '0.17', ...celebrated])],
            ...(move ? { look: { ...look, ui: 'sail' as const } } : {}),
        });
        if (CITRUS) keptSourLookToSail();
        if (move && returning)
            toast.info({
                autoClose: 9000,
                message:
                    'Sour Player 0.17 has a new look, Sail. The older looks are in Sour Studio > Layout.',
            });
    }, []);
    return null;
};
