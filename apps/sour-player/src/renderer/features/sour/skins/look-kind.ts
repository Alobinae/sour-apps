import { CITRUS } from '/@/shared/citrus';

// Which look the app wears (Sour Studio > Layout). Sail (0.17) is the default; the older looks stay
// selectable and keep their own code. Kept free of the store so the store can use it (no import loop):
// the hook (useUi) lives in sour.store.ts.

// the drawings <Icon> uses: auto = the pixel set in Sail, the line set everywhere else
export type IconSet = 'auto' | 'line' | 'pixel';

// sail = 0.17, bubble = 0.13, liquid = v0.10, new = v2 (v0.8-0.9), classic = v0.7
export type SourUi = 'bubble' | 'classic' | 'liquid' | 'new' | 'sail';

const UI_IDS: readonly SourUi[] = ['sail', 'bubble', 'liquid', 'new', 'classic'];

// Citrus Player (the lighter set-up) keeps the plain look; it can still pick Sail
export const DEFAULT_UI: SourUi = CITRUS ? 'classic' : 'sail';

export const isSourUi = (value: unknown): value is SourUi =>
    typeof value === 'string' && (UI_IDS as readonly string[]).includes(value);

// a look's id, with anything unknown (a removed look, an odd saved value) read as the default
export const uiOf = (look?: null | { ui?: unknown }): SourUi => {
    const ui = look?.ui;
    return isSourUi(ui) ? ui : DEFAULT_UI;
};

// the looks built on the round, coloured panels (extra Sour bits like the Albums > Tools tab)
export const isModern = (ui: SourUi) => ui === 'sail' || ui === 'bubble' || ui === 'liquid';

// the pixel set is on: picked by hand, or automatic in Sail on computers (phones keep their own look)
export const iconStyleFor = (
    iconSet: IconSet | undefined,
    ui: SourUi,
    phone: boolean,
): 'line' | 'pixel' => {
    if (iconSet === 'pixel' || iconSet === 'line') return iconSet;
    return ui === 'sail' && !phone ? 'pixel' : 'line';
};

export interface LookInfo {
    id: SourUi;
    name: string;
    note: string;
    // the short name for small pickers (setup guide)
    short: string;
    // the picker's little drawing of the look
    sketch: 'bubble' | 'classic' | 'liquid' | 'new' | 'sail';
    version: string;
}

// Sail first, then the older looks (Sour Studio > Layout and the setup guide)
export const LOOKS: LookInfo[] = [
    {
        id: 'sail',
        name: 'Sail',
        note: 'Tabs across the top, a floating player and a shelf for your playlists and friends',
        short: 'Sail',
        sketch: 'sail',
        version: '0.17',
    },
    {
        id: 'bubble',
        name: 'Bubble',
        note: "Soft, round panels in the colour of the song that's playing",
        short: 'Bubble',
        sketch: 'bubble',
        version: '0.13',
    },
    {
        id: 'liquid',
        name: 'Liquid',
        note: "Glass panels tinted by the playing song's cover",
        short: 'Liquid',
        sketch: 'liquid',
        version: 'v0.10',
    },
    {
        id: 'new',
        name: 'v2',
        note: 'Rounded panels with a sidebar',
        short: 'v2',
        sketch: 'new',
        version: 'v0.9',
    },
    {
        id: 'classic',
        name: 'Classic',
        note: 'The original look',
        short: 'Classic',
        sketch: 'classic',
        version: 'v0.7',
    },
];
