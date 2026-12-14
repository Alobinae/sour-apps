// While any page scrolls, <html> gets .sour-scrolling, so moving backgrounds and the holiday layer hold
// still and scrolling gets the frames. Cleared a moment after the last scroll.
let timer: ReturnType<typeof setTimeout> | undefined;
let on = false;

const stop = () => {
    timer = undefined;
    on = false;
    document.documentElement.classList.remove('sour-scrolling');
};

if (typeof window !== 'undefined') {
    window.addEventListener(
        'scroll',
        () => {
            if (!on) {
                on = true;
                document.documentElement.classList.add('sour-scrolling');
            }
            if (timer) clearTimeout(timer);
            timer = setTimeout(stop, 180);
        },
        { capture: true, passive: true },
    );
}

// While the app window isn't the one in use (music playing behind other windows), <html> gets .sour-away:
// decorative animations and the holiday layer hold still, which saves a lot of power. They carry on
// where they were the moment the window is used again.
if (typeof window !== 'undefined') {
    const away = (on: boolean) => document.documentElement.classList.toggle('sour-away', on);
    window.addEventListener('blur', () => away(true));
    window.addEventListener('focus', () => away(false));
    document.addEventListener('visibilitychange', () =>
        away(document.hidden || !document.hasFocus()),
    );
}

export {};
