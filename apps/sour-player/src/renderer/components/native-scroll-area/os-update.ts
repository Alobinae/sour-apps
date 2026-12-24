// Scrolling a long list adds and removes rows all the time. OverlayScrollbars re-measured the whole list
// (a forced layout) on every one of those changes, which made scrolling stutter. Measuring a few times a
// second is enough for the scrollbar; it looks the same.
export const OS_UPDATE = {
    debounce: {
        env: [0, 100] as [number, number],
        event: [0, 100] as [number, number],
        mutation: [200, 500] as [number, number],
        resize: [0, 100] as [number, number],
    },
};
