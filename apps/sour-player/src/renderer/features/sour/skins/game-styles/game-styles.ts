import { useEffect } from 'react';
import { create } from 'zustand';

import { useMyProfile } from '/@/renderer/features/sour/store/sour.store';

// Game Styles (0.17+): themes for the whole app, bought in the Shop with points. Hermes Music keeps who has
// which one (p.owned "style-<name>") and which one each person uses (their profile's style), so it follows
// them to every device. A style is html[data-game-style="<name>"] on top of the Sail look.
//
// Adding a style (content only, the rest is in place):
//   1. its CSS in this folder as <name>.css, every rule under html.sour-sail[data-game-style='<name>'];
//      animations rest under html.sour-calm (reduced motion or simple mode);
//   2. an entry in GAME_STYLES below (name, a line about it, a few colours for the Shop's preview);
//   3. the item in Hermes Music's STYLE_ITEMS: { id: 'style-<name>', name, price, about }.
// A style Hermes Music sells but this app doesn't know yet shows "Update Sour Player" in the Shop.

export interface GameStyle {
    about: string;
    css: () => Promise<unknown>;
    name: string;
    // background, panel and accent colours for the Shop's little preview
    swatch: [string, string, string];
}

export const GAME_STYLES: Record<string, GameStyle> = {};

export const styleName = (id: string) => id.replace(/^style-/, '');
export const gameStyleOf = (id?: null | string) => (id ? GAME_STYLES[styleName(id)] : undefined);

const loaded = new Set<string>();
const loadGameStyle = (name: string) => {
    const style = GAME_STYLES[name];
    if (!style || loaded.has(name)) return;
    loaded.add(name);
    style.css().catch(() => loaded.delete(name));
};

// "Try" in the Shop: a style for about a minute, then back to your own
export const TRY_MS = 60000;
export const useGameStyleTry = create<{ id: null | string; until: number }>(() => ({
    id: null,
    until: 0,
}));
export const tryGameStyle = (id: null | string) =>
    useGameStyleTry.setState({ id, until: id ? Date.now() + TRY_MS : 0 });

// Puts the Game Style you use (or the one you're trying) on the page. Mounted once (with the gift toasts).
// Only styles you own and this app knows are used; anything else is no style.
export const GameStyleApply = () => {
    const mine = useMyProfile().data;
    const trying = useGameStyleTry((s) => s.id);
    const until = useGameStyleTry((s) => s.until);
    const own = mine?.style && (mine.ownedStyles ?? []).includes(mine.style) ? mine.style : null;
    const id = trying ?? own;
    const name = id && gameStyleOf(id) ? styleName(id) : null;
    useEffect(() => {
        const root = document.documentElement;
        if (!name) {
            delete root.dataset.gameStyle;
            return undefined;
        }
        loadGameStyle(name);
        root.dataset.gameStyle = name;
        return () => {
            delete root.dataset.gameStyle;
        };
    }, [name]);
    useEffect(() => {
        if (!trying) return undefined;
        const timer = window.setTimeout(() => tryGameStyle(null), Math.max(0, until - Date.now()));
        return () => window.clearTimeout(timer);
    }, [trying, until]);
    return null;
};
