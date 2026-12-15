// The page of the Tauri desktop app (src-tauri). Same renderer as the Electron build (electron.vite.config.ts,
// renderer block) with these differences:
// - `is-electron` answers "yes" inside Tauri (src/renderer/platform/is-desktop.ts), so the 221 desktop
//   branches of the page work without being edited;
// - src/renderer/platform/install.ts runs before the app and gives the page its `window.api` (the old
//   Electron preload's API, now backed by the Rust side);
// - the dictionary for Japanese lyrics is shipped with the page (Electron read it in its main process);
// - window drag areas: every `-webkit-app-region` rule becomes a `--sour-drag` value the page's drag code
//   reads (src/renderer/platform/drag.ts);
// - no service worker (it would keep serving old files after an update);
// - a second page, legacy-import.html, for the first start after the Electron app (src-tauri/src/legacy.rs).
import type { Plugin } from 'vite';

import path from 'node:path';
import { defineConfig } from 'vite';
import { ViteEjsPlugin } from 'vite-plugin-ejs';

import { kuromojiDictionaryPlugin } from './vite.kuromoji-plugin';
import { createReactPlugin } from './vite.react-plugin';

const renderer = path.resolve(__dirname, 'src/renderer');

// WebView2 (Windows) is current Chromium; WebKitGTK and macOS WebKit get Safari-level output
const target = process.platform === 'win32' ? 'chrome120' : 'safari16';

// `-webkit-app-region: drag;` becomes `--sour-drag: drag;` (custom properties are inherited, so an element
// knows whether it sits in a drag area or a no-drag one). (0.17.4) The original is dropped: WebView2 does not
// ignore it, it backs every drag and no-drag area with a native window on the app's main thread, and scrolling
// a page moved, made and destroyed hundreds of them, which froze the whole window for seconds at a time.
const APP_REGION = /(?:-webkit-)?app-region\s*:\s*(no-drag|drag|none)\s*(;|(?=\s*\}))/g;

const dragRegionPlugin = (): Plugin => ({
    enforce: 'pre',
    name: 'sour-drag-regions',
    transform(code, id) {
        if (!/\.(css|scss)(\?|$)/.test(id) || !code.includes('app-region')) {
            return null;
        }
        return {
            code: code.replace(APP_REGION, (_match, region: string) => `--sour-drag: ${region};`),
            map: null,
        };
    },
});

// the desktop bridge loads before main.tsx (both end up in one module graph, in this order)
const platformEntryPlugin = (): Plugin => ({
    name: 'sour-platform-entry',
    transformIndexHtml: {
        handler: (html) =>
            html.replace(
                '<script type="module" src="main.tsx"></script>',
                '<script type="module" src="platform/install.ts"></script>\n' +
                    '            <script type="module" src="main.tsx"></script>',
            ),
        order: 'pre',
    },
});

export default defineConfig({
    base: './',
    build: {
        cssMinify: 'esbuild',
        emptyOutDir: true,
        minify: 'esbuild',
        modulePreload: {
            polyfill: false,
        },
        outDir: path.resolve(__dirname, 'out/tauri'),
        rollupOptions: {
            input: {
                index: path.resolve(renderer, 'index.html'),
                // the first start after the Electron app brings its data over here (src-tauri/src/legacy.rs)
                'legacy-import': path.resolve(renderer, 'legacy-import.html'),
            },
        },
        sourcemap: false,
        target,
    },
    css: {
        modules: {
            generateScopedName: 'fs-[name]-[local]',
            localsConvention: 'camelCase',
        },
    },
    define: {
        // Citrus Player, the lighter build (src/shared/citrus.ts)
        'import.meta.env.SOUR_CITRUS': JSON.stringify(process.env.SOUR_CITRUS === '1'),
    },
    plugins: [
        dragRegionPlugin(),
        platformEntryPlugin(),
        createReactPlugin(),
        kuromojiDictionaryPlugin(),
        ViteEjsPlugin({ web: false }),
    ],
    resolve: {
        alias: [
            {
                find: /^is-electron$/,
                replacement: path.resolve(renderer, 'platform/is-desktop.ts'),
            },
            { find: '/@/i18n', replacement: path.resolve(__dirname, 'src/i18n') },
            {
                find: '/@/lyrics-conversion-api',
                replacement: path.resolve(__dirname, 'src/main/features/core/lyrics/furigana.ts'),
            },
            { find: '/@/remote', replacement: path.resolve(__dirname, 'src/remote') },
            { find: '/@/renderer', replacement: renderer },
            { find: '/@/shared', replacement: path.resolve(__dirname, 'src/shared') },
            { find: /^path$/, replacement: path.resolve(renderer, 'shims/path.ts') },
        ],
    },
    root: renderer,
    server: {
        port: 4343,
        strictPort: true,
    },
});
