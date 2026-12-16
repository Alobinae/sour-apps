// What the Rust side tells the page before any of the page's code runs (window.__SOUR_DESKTOP__, written by
// src-tauri/src/window.rs), so it can be read synchronously.
export interface DesktopInfo {
    appName: string;
    citrusBuild: boolean;
    fullscreen: boolean;
    identifier: string;
    maximized: boolean;
    platform: string;
    // the app's link scheme: sourplayer (Citrus Player: citrusplayer)
    scheme: string;
    // the CI start-up check (SOUR_SMOKE=1)
    smoke: boolean;
    version: string;
}

const FALLBACK: DesktopInfo = {
    appName: 'Sour Player',
    citrusBuild: false,
    fullscreen: false,
    identifier: 'com.urmomnumber1.sourplayer',
    maximized: false,
    platform: 'windows',
    scheme: 'sourplayer',
    smoke: false,
    version: '0.0.0',
};

export const desktopInfo = (): DesktopInfo => ({
    ...FALLBACK,
    ...((window as unknown as { __SOUR_DESKTOP__?: Partial<DesktopInfo> }).__SOUR_DESKTOP__ ?? {}),
});
