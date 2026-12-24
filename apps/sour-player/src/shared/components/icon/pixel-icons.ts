import { CITRUS } from '/@/shared/citrus';

// Sour's pixel icon set: one white PNG per drawing (alpha = the drawing), painted in the
// current text color through a CSS mask, so themes and accent colors still apply.
// Names are the file names in ./pixel; *_fill files are solid versions for "filled" states.
const files = import.meta.glob<string>('./pixel/*.png', {
    eager: true,
    import: 'default',
    query: '?url',
});

const url = (name: string): string | undefined => files[`./pixel/${name}.png`];

// AppIcon name -> pixel drawing. Icons missing here keep their line drawing.
const PIXEL_FOR: Record<string, string> = {
    add: 'add',
    album: 'music',
    bell: 'notifications',
    cache: 'cloud',
    // the Sour mark, as in the Sail mast: Sour Player's lemon, Citrus Player's orange
    citrus: CITRUS ? 'orange' : 'lemon',
    clipboardCopy: 'copy',
    collection: 'library',
    delete: 'delete',
    download: 'download',
    duration: 'recent',
    edit: 'edit',
    ellipsisHorizontal: 'more',
    emptyAlbumImage: 'music',
    emptySongImage: 'music',
    error: 'error',
    expand: 'fullscreen',
    externalLink: 'export',
    favorite: 'favorites',
    fileJson: 'file',
    folder: 'open',
    folderClosed: 'folder',
    goToItem: 'diagonal_arrow',
    history: 'recent',
    home: 'home',
    house: 'home',
    info: 'info',
    itemAlbum: 'music',
    itemSong: 'note',
    keyboard: 'keybinds',
    languages: 'language',
    library: 'library',
    library2: 'library',
    listInfinite: 'loop',
    lock: 'locked',
    lockOpen: 'unlocked',
    mediaNext: 'next',
    mediaPause: 'pause',
    mediaPlay: 'play',
    mediaPrevious: 'previous',
    mediaRandom: 'random',
    mediaRepeat: 'repeat',
    mediaRepeatOne: 'repeat_one',
    mediaSettings: 'mix',
    mediaShuffle: 'shuffle',
    mediaSpeed: 'performance',
    mediaStop: 'stop',
    metadata: 'lyrics',
    minus: 'remove',
    palette: 'theme',
    playlist: 'playlist',
    playlistAdd: 'playlist_alt',
    plus: 'add',
    queue: 'queue',
    radio: 'online',
    refresh: 'sync',
    remove: 'remove',
    save: 'save',
    search: 'search',
    settings: 'settings',
    settings2: 'settings',
    share: 'share',
    star: 'about',
    success: 'success',
    track: 'music',
    trophy: 'trophy',
    upload: 'upload',
    volumeMax: 'volume_up',
    volumeMute: 'mute',
    volumeNormal: 'volume_down',
    warn: 'warning',
    waves: 'equalizer',
    wifiOff: 'offline',
    wifiOn: 'online',
    x: 'close',
    xCircle: 'error',
};

/** URL of a pixel drawing by its own name (for places that use the set directly). */
export function pixelIcon(name: string): string | undefined {
    return url(name);
}

/** URL of the pixel drawing for an AppIcon name, or undefined to keep the line icon. */
export function pixelIconUrl(icon: string, filled: boolean): string | undefined {
    const name = PIXEL_FOR[icon];
    if (!name) return undefined;
    return (filled && url(`${name}_fill`)) || url(name);
}
