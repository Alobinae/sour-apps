# Sail: the 0.17 look

> **OWNER DECISIONS FOR THE SHOP BUILDER (2026-12-08, these override your task text):**
> - Do NOT build any Game Styles now (no "Pixel Quest", no "Arcade", no style CSS). The owner's Game Styles
>   will be themes based on real games, coming in the NEXT update with material from the owner.
> - The Shop page in 0.17 shows a friendly "Game Styles - coming soon" state (no items for sale yet), keeping
>   the points header. Keep the server-side plumbing for styles (STYLE_ITEMS empty list, /api/shop/styles,
>   ownership in p.owned 'style-*', equipped.style, html[data-game-style] hook) so the next update only adds
>   content.
> - Refunds: confirmed. Everyone gets back the price of every look they bought (REFUND_POLICY 'list-price').

Sail is Sour Player's default look from 0.17 on (`look.ui = 'sail'`). The owner asked for "everything the same,
but 99% different": every feature stays, nothing may look like Feishin. The older looks (Bubble, Liquid, v2,
Classic) stay selectable in Sour Studio > Layout and keep their own code untouched.

## Shape of the app (desktop)

- **No left sidebar.** That is Feishin's signature; Sail drops it.
- **Mast** (top bar, 56px, part of the window drag area):
  - left: the lemon mark (pixel `lemon` icon) and a **Shelf** button that slides in a left drawer with
    pins, playlists and friends (what the old sidebar listed);
  - center: pill tabs **Home, Library ▾ (Albums, Artists, Songs, Playlists, Instrumentals,
    Versions), Favorites, Sour ▾ (Sour Hub, Shop, Sour Box, Sour Stage, Podcasts, Radio, Sour Studio), Request**;
  - right: a search pill (opens the command palette, shows Ctrl K), inbox, profile avatar, window controls.
- **Deck** (the player): a floating capsule docked bottom center, `width: min(980px, 100% - 32px)`,
  height 76px, fully rounded, glass surface (backdrop blur) with a soft shadow.
  - left: cover (radius 14px; click opens Sour Stage), title / artist (or version name), VersionPill;
  - middle: previous, a big round accent play button, next;
  - progress: a thin line along the capsule's bottom edge (thicker and with times on hover);
  - right: heart, lyrics, queue, volume (popover), and a "more" button for Group Play, Request, Stage,
    visualizer, sleep timer, speed.
- **Queue**: a right-side drawer (380px) over the content, rounded inner corners.
- **Content**: centered, `max-width: 1440px`, padding 32px 40px, 40px between sections. Pages scroll under
  the mast and above the deck (bottom padding = deck height + 32px).

## Phones

Sail reaches the phone shell when `<html>` has both `sour-sail` and `sour-phone` (the Android app, the iPhone
app, narrow windows; `sour-phone` comes from `PhoneShell`). The other looks on phones are untouched.

- **Tab bar** (`mobile-nav`): a floating glass pill above the bottom edge (safe area respected), five places.
  The current place is an accent pill with its name; the others are icons only (named for screen readers).
  Tapping the current place scrolls to the top. A phone on its side gets a narrower bar on the left.
- **Mini player** (`mobile-playerbar`): a glass bubble above the tab bar: the spinning record with its
  progress ring (`layouts/mobile-layout/sail-disc.tsx`), title / artist (or the version), play / pause, next.
  A tap or a swipe up opens Now Playing.
- **Now Playing** (`mobile-fullscreen-player-sail*.tsx`, open state `usePhoneShell().nowPlaying` /
  `setNowPlaying()` in `phone-store.ts`): the cover big (or the record with "Spinning vinyl"), the cover's
  colours blurred behind everything, the version pill, title / artist, seek line with times, a big round
  accent play button between previous and next, then bubbles: heart, lyrics (the Stage's), queue (swaps in
  for the cover) and "more" (a sheet: Group Play, Sour Stage, music video, shuffle, repeat, jump back / ahead,
  sleep timer, speed, volume, rating). Swipe down, the grabber, the arrow, Back or Escape close it; on the
  cover, swipe sideways to skip and up for the queue. The Sour Stage opens over it (z 250 over 240).
- **Top bar** (`PhoneTopBar`): inner pages get a slim glass bar with a round back button and the page's name.
  Tab roots get a big title with your avatar instead (`PhoneRootTitle`), so **a tab's first page shouldn't
  draw its own big title** (the old phone tab pages' `<h1>` is hidden there; `#mobile-layout[data-phone-root]`
  marks those pages).
- **Room for the floating bars**: measured and put on `<html>` while the Sail phone shell shows
  (`sail-phone-space.tsx`):
  - `--phone-top-space`: under the top bar (0 on a tab root);
  - `--phone-bottom-space`: above the mini player and tab bar, safe area included;
  - `--phone-page-h`: the height left between the two (scroll areas of their own use it).
  The layout's `<main>` is already padded by the first two, so pages scroll under the bars, and pages add
  only a little air at their end (never the bar space again). Something sticky in a page that scrolls in
  `<main>` uses `top: 0`: sticky offsets count from inside `<main>`'s padding, so it lands under the top bar.
  A tab's first page gets the big title above it in `<main>` (not Favorites and Request, which bring their
  own). A page can name itself in the top bar with
  `usePhoneTitle('Name')` (`phone-store.ts`).
- **Sheets, menus, panels**: `src/shared/styles/sail/phone.css` (under `html.sour-sail.sour-phone`): sheets
  and the long-press menu on `--sail-pop` with 28px top corners and a grab handle, Sail menus and toasts,
  drawers clear of the notch, pill buttons and inputs. `sour-phone.css` still does the phone behaviour (sheets
  from the bottom, finger sizes); `sour-ios.css` keeps only its behaviour rules in Sail (`:where()` scoped).
- Sizes: 320px to about 900px wide, phones on their side (two columns in Now Playing), large text (heights
  are minimums, the bars are measured). `html.sour-calm` fades instead of sliding; `sour-lowpower` drops the
  blurs.

## Tokens

Everything derives from the theme variables, so skins and Customize colors keep working. Define these on
`html.sour-sail` and use only them in Sail CSS:

```css
--sail-bg: var(--theme-colors-background);
--sail-fg: var(--theme-colors-foreground);
--sail-muted: var(--theme-colors-foreground-muted);
--sail-accent: var(--theme-colors-primary-filled, var(--theme-colors-primary));
--sail-on-accent: var(--theme-colors-primary-contrast, #fff);
--sail-surface: color-mix(in srgb, var(--theme-colors-foreground) 6%, transparent);
--sail-surface-2: color-mix(in srgb, var(--theme-colors-foreground) 10%, transparent);
--sail-line: color-mix(in srgb, var(--theme-colors-foreground) 12%, transparent);
--sail-glass: color-mix(in srgb, var(--theme-colors-background) 72%, transparent);
--sail-r-s: 10px;  --sail-r-m: 16px;  --sail-r-l: 24px;  --sail-r-pill: 999px;
--sail-shadow: 0 12px 40px rgb(0 0 0 / 35%);
--sail-ease: cubic-bezier(0.2, 0.8, 0.2, 1);
```

## Building blocks

- **Section**: title 22px, weight 800, letter-spacing -0.02em; a "See all" pill on the right.
- **Cover card**: cover first (radius `--sail-r-l` for albums and playlists, round for artists), title 14px
  weight 600 under it, subtitle 12px muted. Hover lifts 4px and shows a round accent play button in the
  cover's bottom-right corner. Grid: `repeat(auto-fill, minmax(180px, 1fr))`, gap 24px.
- **Song row**: 56px tall, radius `--sail-r-m`, cover 40px (radius 8px), title over artist, album, duration
  at the right; background only on hover or when playing (accent tint). No table grid lines, no column
  headers unless sorting is needed.
- **Buttons**: pill-shaped; primary = accent fill; secondary = `--sail-surface-2`; icon buttons 36px round.
- **Panels / sheets / drawers**: `--sail-surface` on `--sail-bg`, radius `--sail-r-l`, 1px `--sail-line` border.
- **Icons**: Sail turns on the pixel icon set (`setIconStyle('pixel')` from
  `src/shared/components/icon/icon-style.ts`) on computers and phones alike (`iconStyleFor` in
  `skins/look-kind.ts`; Pixel or Line picked by hand in Sour Studio > Layout > Icon drawings still wins); use
  `<Icon icon=...>` everywhere, never react-icons directly. `pixel-icons.ts` maps icon names to the owner's
  drawings (`src/shared/components/icon/pixel`); for one spot only use `<Icon icon=... pixel="drawing">`.
  A pixel drawing is a masked `<span>` painted in its text colour, so CSS that colours an icon targets a class
  on the `<Icon>` (or its wrapper), never `svg` alone.
- **Motion**: 160-220ms with `--sail-ease`. Under `html.sour-calm` (reduced motion or simple mode) use fades
  only, no movement.

## Rules for Sail code

- New Sail components live in their own folders with their own `*.module.css`; global restyling of shared
  pieces goes in `src/shared/styles/sour-sail.css` under `html.sour-sail:not(.sour-phone, .sour-ios)`.
- Never edit the old looks' CSS (sour-v8.css, sour-v10.css, sour-bubble.css) for Sail.
- Keep hidden helpers mounted exactly once (SourWatchers, ListenAlong, AlongHost, HermesUpdateButton).
- Honour simple mode and the player bar's hidden buttons.
- No badges, easter eggs or celebration screens (owner's taste); a toast is enough.
