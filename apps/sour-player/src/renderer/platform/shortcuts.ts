import { invoke } from '@tauri-apps/api/core';
import { register, unregister } from '@tauri-apps/plugin-global-shortcut';

import { bus } from './bus';
import { desktopInfo } from './desktop-info';

// Global shortcuts, which work while the app is in the background: the ones picked in Settings > Hotkeys
// (port of the Electron main process's set-global-shortcuts), the media keys, and Ctrl+Alt+R for a request.
// Each one ends in the same messages the Electron main process sent, so the page code is unchanged.

interface Binding {
    allowGlobal?: boolean;
    hotkey: string;
    isGlobal: boolean;
}

// binding name -> the message the player listens to (src/main/index.ts HOTKEY_ACTIONS)
const ACTIONS: Record<string, string> = {
    next: 'renderer-player-next',
    nextAlbum: 'renderer-player-next-album',
    pause: 'renderer-player-pause',
    play: 'renderer-player-play',
    playPause: 'renderer-player-play-pause',
    previous: 'renderer-player-previous',
    previousAlbum: 'renderer-player-previous-album',
    skipBackward: 'renderer-player-skip-backward',
    skipForward: 'renderer-player-skip-forward',
    stop: 'renderer-player-stop',
    toggleRepeat: 'renderer-player-toggle-repeat',
    toggleShuffle: 'renderer-player-toggle-shuffle',
    volumeDown: 'renderer-player-volume-down',
    volumeMute: 'renderer-player-volume-mute',
    volumeUp: 'renderer-player-volume-up',
};

const MEDIA_KEYS: Record<string, string> = {
    MediaPlayPause: 'renderer-player-play-pause',
    MediaStop: 'renderer-player-stop',
    MediaTrackNext: 'renderer-player-next',
    MediaTrackPrevious: 'renderer-player-previous',
};

const QUICK_REQUEST = 'CommandOrControl+Alt+R';

// the page's key names (shared/utils/keyboard-code-to-hotkey.ts) in the shortcut plugin's words
const KEY_NAMES: Record<string, string> = {
    "'": 'Quote',
    ',': 'Comma',
    '.': 'Period',
    '/': 'Slash',
    ';': 'Semicolon',
    '[': 'BracketLeft',
    '\\': 'Backslash',
    ']': 'BracketRight',
    '`': 'Backquote',
    alt: 'Alt',
    arrowdown: 'ArrowDown',
    arrowleft: 'ArrowLeft',
    arrowright: 'ArrowRight',
    arrowup: 'ArrowUp',
    backspace: 'Backspace',
    ctrl: 'Control',
    delete: 'Delete',
    end: 'End',
    enter: 'Enter',
    equal: 'Equal',
    escape: 'Escape',
    home: 'Home',
    insert: 'Insert',
    meta: 'Super',
    minus: 'Minus',
    mod: 'CommandOrControl',
    numpadadd: 'NumpadAdd',
    numpaddecimal: 'NumpadDecimal',
    numpaddivide: 'NumpadDivide',
    numpadenter: 'NumpadEnter',
    numpadmultiply: 'NumpadMultiply',
    numpadsubtract: 'NumpadSubtract',
    pagedown: 'PageDown',
    pageup: 'PageUp',
    shift: 'Shift',
    space: 'Space',
    tab: 'Tab',
};

export const toAccelerator = (hotkey: string): string =>
    hotkey
        .split('+')
        .filter(Boolean)
        .map((part) => {
            const key = part.toLowerCase();
            if (KEY_NAMES[key]) {
                return KEY_NAMES[key];
            }
            if (/^numpad\d$/.test(key)) {
                return `Numpad${key.slice(6)}`;
            }
            if (/^f\d{1,2}$/.test(key)) {
                return key.toUpperCase();
            }
            return key.length === 1 ? key.toUpperCase() : part;
        })
        .join('+');

let bindingKeys: string[] = [];
let mediaKeys: string[] = [];
let mediaKeysOn = false;
let quickRequestOn = false;
// one at a time: registering and unregistering the same keys must not overlap
let queue: Promise<unknown> = Promise.resolve();
const serial = (job: () => Promise<unknown>) => {
    queue = queue.then(job).catch((error) => console.warn('[desktop] shortcuts', error));
    return queue;
};

const pressed =
    (channel: string) =>
    ({ state }: { state: string }) => {
        if (state === 'Pressed') {
            bus.emit(channel);
        }
    };

const tryRegister = async (accelerator: string, onPress: (e: { state: string }) => void) => {
    try {
        await register(accelerator, onPress);
        return true;
    } catch (error) {
        console.warn(`[desktop] could not take the shortcut ${accelerator}`, error);
        return false;
    }
};

const setting = (property: string) => invoke<unknown>('settings_get', { property });

// the media keys, unless the page's own media session handles them (as in the Electron app)
const wantMediaKeys = async () => {
    if ((await setting('global_media_hotkeys')) === false) {
        return false;
    }
    const mediaSession = (await setting('mediaSession')) === true;
    const playbackType = (await setting('playbackType')) ?? 'web';
    const linux = desktopInfo().platform === 'linux';
    return !mediaSession || linux || playbackType !== 'web';
};

const applyMediaKeys = async (on: boolean) => {
    if (mediaKeysOn) {
        await unregister(mediaKeys).catch(() => undefined);
        mediaKeys = [];
        mediaKeysOn = false;
    }
    if (!on || !(await wantMediaKeys())) {
        return;
    }
    for (const [key, channel] of Object.entries(MEDIA_KEYS)) {
        if (await tryRegister(key, pressed(channel))) {
            mediaKeys.push(key);
        }
    }
    mediaKeysOn = true;
};

// which global shortcuts this app holds now (the CI start-up check reports them)
export const heldShortcuts = () =>
    serial(async () => undefined).then(() => ({
        bindings: [...bindingKeys],
        media: [...mediaKeys],
        quickRequest: quickRequestOn,
    }));

export const setMediaKeys = (on: boolean) => serial(() => applyMediaKeys(on));

// window.api.ipc.send('set-global-shortcuts', bindings)
export const setGlobalShortcuts = (bindings: Record<string, Binding>) =>
    serial(async () => {
        if (bindingKeys.length) {
            await unregister(bindingKeys).catch(() => undefined);
        }
        bindingKeys = [];
        for (const [action, binding] of Object.entries(bindings ?? {})) {
            const channel = ACTIONS[action];
            if (!channel || !binding?.isGlobal || !binding.hotkey) {
                continue;
            }
            const accelerator = toAccelerator(binding.hotkey);
            if (bindingKeys.includes(accelerator)) {
                continue;
            }
            if (await tryRegister(accelerator, pressed(channel))) {
                bindingKeys.push(accelerator);
            }
        }
        await applyMediaKeys(true);
    });

// Ctrl+Alt+R anywhere: the app comes to the front with the request box open
export const setQuickRequest = (on: boolean) =>
    serial(async () => {
        if (quickRequestOn) {
            await unregister(QUICK_REQUEST).catch(() => undefined);
            quickRequestOn = false;
        }
        if (!on) {
            return;
        }
        quickRequestOn = await tryRegister(QUICK_REQUEST, ({ state }) => {
            if (state !== 'Pressed') {
                return;
            }
            invoke('window_show')
                .catch(() => undefined)
                .finally(() => bus.emit('sour-quick-request-open'));
        });
    });
