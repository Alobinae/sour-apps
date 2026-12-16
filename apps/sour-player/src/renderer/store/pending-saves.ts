// Stores that wait a moment before writing to disk register their "write now" here, so the
// desktop app can save them before it quits or restarts (the page gets no pagehide there).
// The wait is capped so quitting never hangs on a slow write.
const PENDING_SAVES_MAX_WAIT_MS = 1500;

const savers = new Set<() => Promise<unknown>>();

export const addPendingSave = (save: () => Promise<unknown>) => {
    savers.add(save);
};

export const flushPendingSaves = (): Promise<void> => {
    const all = Promise.all([...savers].map((save) => save().catch(() => undefined)));
    return Promise.race([
        all.then(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, PENDING_SAVES_MAX_WAIT_MS)),
    ]);
};
