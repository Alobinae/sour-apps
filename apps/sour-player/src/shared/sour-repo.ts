// Where Sour Player lives on GitHub (0.17 on): the monorepo Alobinae/sour-apps, which holds every Sour app
// under apps/<name> (Sour Player is apps/sour-player). Apps up to 0.16.x read the old fork Alobinae/feishin
// (once Urmomnumber1/feishin); that repo stays as it is so they can still find their way here.
//
// Releases of every app in the repo share one list, so each app keeps its own tag prefix. Sour Player's are
// v<ver> (computers, with sour-web.tar.gz for Hermes Music), mobile-v<ver> and citrus-mobile-v<ver>
// (Android), ios-v<ver> and tv-ios-v<ver> (iPhone, Apple TV). Another app must not use tags starting with
// "v" plus a digit, or with those prefixes, and must never be published as the repo's "latest" release:
// Hermes Music's download links use releases/latest/download/Sour-Player-....
export const SOUR_REPO_OWNER = 'Alobinae';
export const SOUR_REPO_NAME = 'sour-apps';
export const SOUR_REPO = `${SOUR_REPO_OWNER}/${SOUR_REPO_NAME}`;
// Sour Player's folder in the repo
export const SOUR_APP_DIR = 'apps/sour-player';

// what the app shows and sends (About, the lyrics site's User-Agent)
export const SOUR_REPO_SITE = `github.com/${SOUR_REPO}`;
export const SOUR_REPO_URL = `https://${SOUR_REPO_SITE}`;
export const SOUR_ISSUES_URL = `${SOUR_REPO_URL}/issues`;

// GitHub's list of releases (newest first), and the pages people open
export const SOUR_RELEASES_API = `https://api.github.com/repos/${SOUR_REPO}/releases`;
export const SOUR_RELEASES_PAGE = `${SOUR_REPO_URL}/releases`;
export const SOUR_LATEST_RELEASE_PAGE = `${SOUR_RELEASES_PAGE}/latest`;
export const sourReleasePage = (tag: string) =>
    `${SOUR_RELEASES_PAGE}/tag/${encodeURIComponent(tag)}`;
// a file of a release (computers' updater feed, APKs, .ipa)
export const sourReleaseFolder = (tag: string) => `${SOUR_RELEASES_PAGE}/download/${tag}/`;

// the branch released files are read from raw (the iPhone SideStore source); release tooling moves it to
// each published release
export const SOUR_RELEASE_BRANCH = 'release';
export const SOUR_RAW_RELEASE = `https://raw.githubusercontent.com/${SOUR_REPO}/${SOUR_RELEASE_BRANCH}/${SOUR_APP_DIR}`;
export const SOUR_SIDESTORE_URL = `${SOUR_RAW_RELEASE}/mobile/sidestore.json`;
