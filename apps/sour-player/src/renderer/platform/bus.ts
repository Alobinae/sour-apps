import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

// The page's side of the old ipcRenderer.on / send: listeners per channel, called as (event, ...args) like
// Electron's. Messages come from the Rust side ("sour-bus" event, src-tauri/src/bus.rs) and from the page's
// own desktop code (global shortcuts, links).

type Listener = (event: any, ...args: any[]) => void;

const listeners = new Map<string, Set<Listener>>();
// messages for a channel nobody listens to yet, kept until someone does (a link the app was opened with
// arrives before the page part that handles it has mounted)
const held = new Map<string, unknown[][]>();

export const bus = {
    emit(channel: string, ...args: unknown[]) {
        const set = listeners.get(channel);
        if (!set?.size) {
            return;
        }
        for (const listener of [...set]) {
            try {
                listener(null, ...args);
            } catch (error) {
                console.error(`[desktop] a "${channel}" listener failed`, error);
            }
        }
    },
    // like emit, but kept for the first listener if there is none yet
    emitHeld(channel: string, ...args: unknown[]) {
        if (listeners.get(channel)?.size) {
            bus.emit(channel, ...args);
            return;
        }
        held.set(channel, [...(held.get(channel) ?? []), args]);
    },
    off(channel: string, listener: Listener) {
        listeners.get(channel)?.delete(listener);
    },
    offAll(channel: string) {
        listeners.delete(channel);
    },
    on(channel: string, listener: Listener): () => void {
        let set = listeners.get(channel);
        if (!set) {
            set = new Set();
            listeners.set(channel, set);
        }
        set.add(listener);
        const waiting = held.get(channel);
        if (waiting) {
            held.delete(channel);
            setTimeout(() => waiting.forEach((args) => bus.emit(channel, ...args)), 0);
        }
        return () => {
            listeners.get(channel)?.delete(listener);
        };
    },
};

export const startBus = () =>
    listen<{ args?: unknown; channel: string }>('sour-bus', ({ payload }) => {
        const args = Array.isArray(payload.args) ? payload.args : [];
        bus.emit(payload.channel, ...args);
    });

const failed = (what: string) => (error: unknown) =>
    console.warn(`[desktop] ${what} did not work`, error);

// a command whose answer nobody waits for
export const fire = (command: string, args?: Record<string, unknown>) => {
    invoke(command, args).catch(failed(command));
};
