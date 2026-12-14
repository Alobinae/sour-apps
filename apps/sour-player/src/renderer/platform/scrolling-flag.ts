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

export {};
