import { useEffect } from 'react';
import { useLocation } from 'react-router';

import { isTabRoot } from '/@/renderer/features/sour/mobile/mobile-nav';

// (0.17) Sail on phones: how much of the page the floating bars cover, measured, so pages can keep it free.
// Put on <html> while the Sail phone shell shows (docs/sail.md, "Phones"):
// - --phone-top-space: under the top bar on inner pages (0px on a tab's first page)
// - --phone-bottom-space: above the mini player and the tab bar, safe area included, plus a little air
// - --phone-page-h: the height left for a page between the two (a scroll area of its own can use it)
// The layout's <main> is already padded by the first two; they are measured (not guessed) so large text, a phone
// on its side and the mini player coming and going all stay right.
const AIR = 12;
const VARS = ['--phone-top-space', '--phone-bottom-space', '--phone-page-h'];

// mounted while the Sail phone shell shows; it also marks a tab's first page on the layout (data-phone-root)
export const SailPhoneSpace = ({ shell }: { shell: boolean }) => {
    const { pathname } = useLocation();
    const tabRoot = isTabRoot(pathname);
    useEffect(() => {
        const layout = document.getElementById('mobile-layout');
        layout?.toggleAttribute('data-phone-root', tabRoot && !shell);
        return () => layout?.removeAttribute('data-phone-root');
    }, [shell, tabRoot]);

    useEffect(() => {
        const root = document.documentElement;
        const layout = document.getElementById('mobile-layout');
        const main = layout?.querySelector<HTMLElement>(':scope > main');
        if (!layout || !main) return undefined;

        let frame = 0;
        const measure = () => {
            frame = 0;
            const height = layout.clientHeight;
            // the highest of the floating bars that show (offsetTop: transforms, like a press, don't count)
            let top = height;
            for (const el of layout.querySelectorAll<HTMLElement>(
                ':scope > [data-phone-float], :scope > #player-bar [data-phone-float]',
            )) {
                if (el.offsetHeight <= 0) continue;
                let y = 0;
                for (let node: HTMLElement | null = el; node && node !== layout; ) {
                    y += node.offsetTop;
                    node = node.offsetParent as HTMLElement | null;
                }
                top = Math.min(top, y);
            }
            const bottom = Math.max(0, Math.ceil(height - top)) + AIR;
            const bar = layout.querySelector<HTMLElement>(':scope > [data-phone-topbar]');
            const topSpace = bar ? bar.offsetTop - main.offsetTop + bar.offsetHeight + 8 : 0;
            const title = main.querySelector<HTMLElement>(':scope > [data-phone-root-title]');
            const page = Math.max(
                0,
                main.clientHeight - topSpace - bottom - (title ? title.offsetHeight : 0),
            );
            root.style.setProperty('--phone-top-space', `${topSpace}px`);
            root.style.setProperty('--phone-bottom-space', `${bottom}px`);
            root.style.setProperty('--phone-page-h', `${page}px`);
        };
        const soon = () => {
            if (!frame) frame = requestAnimationFrame(measure);
        };

        measure();
        const watch = new ResizeObserver(soon);
        watch.observe(layout);
        for (const el of layout.querySelectorAll<HTMLElement>(
            ':scope > [data-phone-float], :scope > #player-bar, :scope > [data-phone-topbar], :scope > main > [data-phone-root-title]',
        ))
            watch.observe(el);
        // the mini player's card comes and goes inside its holder
        const player = layout.querySelector<HTMLElement>(':scope > #player-bar');
        const changes = new MutationObserver(soon);
        if (player) changes.observe(player, { childList: true, subtree: true });
        window.addEventListener('orientationchange', soon);
        return () => {
            cancelAnimationFrame(frame);
            watch.disconnect();
            changes.disconnect();
            window.removeEventListener('orientationchange', soon);
        };
    }, [pathname, shell]);

    // gone (another look, or the computer layout): pages go back to measuring themselves
    useEffect(
        () => () => {
            const root = document.documentElement;
            VARS.forEach((name) => root.style.removeProperty(name));
        },
        [],
    );
    return null;
};
