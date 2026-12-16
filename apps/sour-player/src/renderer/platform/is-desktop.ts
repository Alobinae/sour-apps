// Stands in for the `is-electron` package in the Tauri build (tauri.vite.config.ts aliases it here): "is this
// the desktop app?" is true inside Tauri, so every `isElectron() ? window.api.x : null` branch of the page
// keeps working. (Renamed to isDesktop everywhere once the Electron build is gone.)
const isDesktop = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

// "is this the Tauri app?" (false in the Electron app, where `is-electron` is the real package)
export const isTauri = isDesktop;

export default isDesktop;
