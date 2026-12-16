import { getCurrentWindow } from '@tauri-apps/api/window';

// Moving the window by its drag areas. The page marks them with `-webkit-app-region: drag / no-drag` (the
// Electron way); the Tauri build turns each value into `--sour-drag` (tauri.vite.config.ts; WebView2 must not
// see the original, it freezes the window while pages scroll) and this reads it under the mouse. Like
// Electron: a point is a drag point when it is inside a drag area and inside no no-drag area. Also usable
// directly: data-drag / data-no-drag attributes.
// Double-click maximises or restores, as a title bar does.

// things that take their own clicks even inside a drag area
const OWN_CLICKS = [
    'a[href]',
    'button',
    'input',
    'label',
    'option',
    'select',
    'textarea',
    '[contenteditable=""]',
    '[contenteditable="true"]',
    '[role="button"]',
    '[role="checkbox"]',
    '[role="menuitem"]',
    '[role="option"]',
    '[role="slider"]',
    '[role="switch"]',
    '[role="tab"]',
    '[data-no-drag]',
].join(',');

const regionOf = (el: Element) => getComputedStyle(el).getPropertyValue('--sour-drag').trim();

const isDragPoint = (event: MouseEvent) => {
    const target = event.target;
    // Tauri's own drag attribute is handled by Tauri, but only on the element that has it: the text and gaps
    // inside such a bar are drag points here
    if (
        !(target instanceof Element) ||
        target.hasAttribute('data-tauri-drag-region') ||
        target.closest(OWN_CLICKS)
    ) {
        return false;
    }
    let drag = target.closest('[data-drag]') !== null;
    for (const el of document.elementsFromPoint(event.clientX, event.clientY)) {
        const region = regionOf(el);
        if (region === 'no-drag') {
            return false;
        }
        if (region === 'drag') {
            drag = true;
        }
    }
    return drag;
};

export const startDragAreas = () => {
    const win = getCurrentWindow();
    document.addEventListener('mousedown', (event) => {
        if (event.button !== 0 || event.defaultPrevented || !isDragPoint(event)) {
            return;
        }
        event.preventDefault();
        const done = event.detail === 2 ? win.toggleMaximize() : win.startDragging();
        done.catch((error) => console.warn('[desktop] window drag', error));
    });
};
