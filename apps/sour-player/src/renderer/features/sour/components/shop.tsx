import { useEffect, useRef } from 'react';

import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { shopPost, useLooks, useStyleShop } from '/@/renderer/features/sour/shop/shop-api';
import { GameStyleApply } from '/@/renderer/features/sour/skins/game-styles/game-styles';
import { useMyProfile, useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { toast } from '/@/shared/components/toast/toast';

// The Shop is a page since 0.17 (features/sour/shop/shop-route.tsx) and every look is free in Edit profile.
// What stays here runs in the background, mounted once: gifts that arrived, and the Game Style you use.

const GiftToasts = () => {
    const url = useHermesUrl();
    const me = useSourStore((s) => s.me);
    const mine = useMyProfile().data;
    const styleShop = useStyleShop();
    const styles = styleShop.data;
    const ready = styleShop.isFetched;
    const looks = useLooks().data;
    const shown = useRef(false);
    useEffect(() => {
        const fresh = (mine?.gifts ?? []).filter((g) => !g.seen);
        if (!fresh.length || !me || !ready || shown.current) return;
        shown.current = true;
        for (const g of fresh) {
            const name =
                styles?.items.find((i) => i.id === g.item)?.name ??
                looks?.items.find((i) => i.id === g.item)?.name ??
                'something from the Shop';
            toast.success({
                autoClose: 12000,
                message: `${g.from} gave you ${name}${g.note ? `: "${g.note}"` : ''} - use it from the Shop`,
            });
        }
        shopPost(url, 'gifts/seen', { key: me.key, profile: me.id }).catch(() => {});
    }, [looks, me, mine?.gifts, ready, styles, url]);
    return null;
};

export const ShopGifts = () => (
    <>
        <GiftToasts />
        <GameStyleApply />
    </>
);
