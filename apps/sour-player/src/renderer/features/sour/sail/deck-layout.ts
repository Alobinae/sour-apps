import {
    type PointerEvent as ReactPointerEvent,
    type RefObject,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

// (0.17) The deck's layout, yours to change: the third bubble holds up to 5 buttons you pinned from "more",
// and the bubbles (record, dock, your bubble) can be dragged into any order. Kept on this computer.

export type BubbleId = 'dock' | 'pins' | 'record';

export const DEFAULT_ORDER: BubbleId[] = ['record', 'dock', 'pins'];
export const MAX_PINS = 5;

interface DeckLayout {
    order: BubbleId[];
    pins: string[];
    // the "more" tray (not kept)
    trayOpen: boolean;
}

export const useDeckLayout = create<DeckLayout>()(
    persist((): DeckLayout => ({ order: DEFAULT_ORDER, pins: [], trayOpen: false }), {
        name: 'sour-deck-layout',
        partialize: (state) => ({ order: state.order, pins: state.pins }),
        version: 1,
    }),
);

// a saved order that lost or doubled a bubble (older or hand-edited data) falls back to the usual one
export const cleanOrder = (order: unknown): BubbleId[] => {
    if (!Array.isArray(order)) return DEFAULT_ORDER;
    const known = order.filter((id): id is BubbleId => DEFAULT_ORDER.includes(id as BubbleId));
    return new Set(known).size === DEFAULT_ORDER.length && known.length === DEFAULT_ORDER.length
        ? known
        : DEFAULT_ORDER;
};

export const togglePin = (id: string) =>
    useDeckLayout.setState((state) => {
        if (state.pins.includes(id)) return { pins: state.pins.filter((p) => p !== id) };
        if (state.pins.length >= MAX_PINS) return state;
        return { pins: [...state.pins, id] };
    });

export const setTrayOpen = (open: ((was: boolean) => boolean) | boolean) =>
    useDeckLayout.setState((state) => ({
        trayOpen: typeof open === 'function' ? open(state.trayOpen) : open,
    }));

export const resetDeckOrder = () => useDeckLayout.setState({ order: DEFAULT_ORDER });

// how long a press on a button has to rest before it picks up the bubble instead of clicking
const HOLD_MS = 350;
// how far a press on a bubble's empty space moves before it becomes a drag
const DRAG_PX = 5;
// how far a press on a button may wander before the pick-up is off
const SLOP_PX = 8;
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

const calm = () => document.documentElement.classList.contains('sour-calm');

interface Drag {
    active: boolean;
    el: HTMLElement;
    id: BubbleId;
    interactive: boolean;
    // where the pointer is now
    lastX: number;
    originLeft: number;
    startX: number;
    startY: number;
    timer?: number;
}

// everything the drag needs, made once per deck (plain closures: no re-renders while the pointer moves)
const makeDragger = (
    setLive: (order: BubbleId[] | null) => void,
    orderRef: RefObject<BubbleId[]>,
) => {
    const els = new Map<BubbleId, HTMLElement>();
    const lastLeft = new Map<BubbleId, number>();
    const refs = new Map<BubbleId, (el: HTMLElement | null) => void>();
    let drag: Drag | null = null;
    let live: BubbleId[] | null = null;

    // the dragged bubble sits under the pointer wherever its slot is right now
    const follow = (d: Drag) => {
        const dx = d.lastX - d.startX;
        d.el.style.transform = `translateX(${dx - (d.el.offsetLeft - d.originLeft)}px) scale(1.03)`;
    };

    const place = (clientX: number) => {
        if (!drag) return;
        const d = drag;
        d.lastX = clientX;
        follow(d);
        const dx = clientX - d.startX;
        const current = live ?? orderRef.current;
        const center = d.originLeft + dx + d.el.offsetWidth / 2;
        // the bubbles showing, left to right, without the dragged one
        // (a bubble hidden on a small window has no offsetParent)
        const rest = current.filter((id) => id !== d.id && !!els.get(id)?.offsetParent);
        const before = rest.filter((id) => {
            const el = els.get(id)!;
            return el.offsetLeft + el.offsetWidth / 2 < center;
        }).length;
        const next = current.filter((id) => id !== d.id);
        const anchor = rest[before];
        next.splice(anchor ? next.indexOf(anchor) : next.length, 0, d.id);
        if (next.join() !== current.join()) {
            live = next;
            setLive(next);
        }
    };

    const begin = () => {
        if (!drag || drag.active) return;
        drag.active = true;
        drag.el.dataset.dragging = 'true';
        document.documentElement.classList.add('sail-deck-dragging');
        live = orderRef.current;
    };

    const onMove = (e: PointerEvent) => {
        if (!drag) return;
        if (!drag.active) {
            const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
            if (drag.interactive) {
                if (dist > SLOP_PX) stop(false);
                return;
            }
            if (dist < DRAG_PX) return;
            begin();
        }
        e.preventDefault();
        place(e.clientX);
    };
    const onUp = () => stop(true);
    const onCancel = () => stop(false);

    function stop(commit: boolean) {
        const d = drag;
        drag = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        if (!d) return;
        window.clearTimeout(d.timer);
        if (!d.active) return;
        const from = d.el.style.transform;
        d.el.style.transform = '';
        delete d.el.dataset.dragging;
        document.documentElement.classList.remove('sail-deck-dragging');
        if (from && !calm()) {
            d.el.animate([{ transform: from }, { transform: 'none' }], {
                duration: 200,
                easing: EASE,
            });
        }
        // the click that ends a drag isn't a click on whatever was under the pointer
        const swallow = (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener('click', swallow, true), 400);
        const final = live;
        live = null;
        if (commit && final) useDeckLayout.setState({ order: final });
        setLive(null);
    }

    const down = (id: BubbleId) => (e: ReactPointerEvent<HTMLElement>) => {
        if (e.button !== 0 || drag) return;
        const target = e.target as HTMLElement;
        const el = els.get(id);
        if (!el) return;
        // A pop-up opened from the bubble (volume, "more", a menu) is drawn elsewhere on the page, but React
        // still hands its presses up to the bubble: those are not presses on the bubble. (Dragging the volume
        // line used to pick the whole bubble up and carry it along.)
        if (!el.contains(target)) return;
        // the seek line and sliders keep their own dragging (a slider's line too, not only its handle)
        if (
            target.closest(
                '[data-no-drag], input, textarea, [role="slider"], .mantine-Slider-root, [role="dialog"], [role="menu"]',
            )
        ) {
            return;
        }
        const interactive = !!target.closest('button, a, [role="button"]');
        drag = {
            active: false,
            el,
            id,
            interactive,
            lastX: e.clientX,
            originLeft: el.offsetLeft,
            startX: e.clientX,
            startY: e.clientY,
        };
        if (interactive) drag.timer = window.setTimeout(begin, HOLD_MS);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
    };

    const refFor = (id: BubbleId) => {
        let ref = refs.get(id);
        if (!ref) {
            ref = (el: HTMLElement | null) => {
                if (el) els.set(id, el);
                else {
                    els.delete(id);
                    lastLeft.delete(id);
                }
            };
            refs.set(id, ref);
        }
        return ref;
    };

    // after a re-order the others glide to their new places; the dragged one stays under the pointer
    const glide = () => {
        for (const [id, el] of els) {
            const now = el.offsetLeft;
            const before = lastLeft.get(id);
            lastLeft.set(id, now);
            if (before === undefined || before === now) continue;
            if (drag?.active && drag.id === id) continue;
            if (calm()) continue;
            el.animate([{ transform: `translateX(${before - now}px)` }, { transform: 'none' }], {
                duration: 240,
                easing: EASE,
            });
        }
        // keep the dragged bubble under the pointer now that its slot moved
        if (drag?.active) follow(drag);
    };

    const bind = (id: BubbleId) => ({
        'data-bubble': id,
        onPointerDown: down(id),
        ref: refFor(id),
    });

    return { bind, glide, stop: () => stop(false) };
};

// Drag the bubbles around: press on a bubble's empty space and move, or press and hold anywhere on it
// (even on a button) for a moment, then move. The others slide out of the way; the order is kept on release.
export const useBubbleDrag = (order: BubbleId[]) => {
    const [live, setLive] = useState<BubbleId[] | null>(null);
    const orderRef = useRef(order);
    useLayoutEffect(() => {
        orderRef.current = order;
    }, [order]);
    const [dragger] = useState(() => makeDragger(setLive, orderRef));
    const shown = live ?? order;
    const key = shown.join();

    useLayoutEffect(() => {
        dragger.glide();
    }, [dragger, key]);
    useEffect(() => () => dragger.stop(), [dragger]);

    return { bind: dragger.bind, shown };
};
