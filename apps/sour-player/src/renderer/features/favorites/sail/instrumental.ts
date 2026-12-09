import { type SongVersion } from '/@/renderer/features/sour/versions/versions';

// (0.17) Is this version the song without the singing? Hermes Music can say so itself (kind: 'instrumental');
// before that, and for versions added by hand, the name tells ("Instrumental", "Karaoke", "Off vocal").
// Instrumentals show as a CD on the Favorites page, every other version as a vinyl record.
const BY_NAME =
    /\b(instrumental|karaoke|off[\s-]?vocals?|no[\s-]?vocals?|backing[\s-]?track|minus[\s-]?one)\b/i;

export const isInstrumentalVersion = (
    version: Pick<SongVersion, 'label'> & { kind?: null | string },
) => version.kind === 'instrumental' || BY_NAME.test(version.label || '');
