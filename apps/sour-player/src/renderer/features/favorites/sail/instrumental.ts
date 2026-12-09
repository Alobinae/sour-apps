import { type SongVersion } from '/@/renderer/features/sour/versions/versions';

// (0.17) Is this version the song without the singing? Hermes Music 3.18+ says what kind a version is (worked out
// from the name, and the owner can change it), so its answer wins, even "nothing in particular" (null). Only an
// older Hermes Music, which sends no kind at all, leaves it to the name ("Instrumental", "Karaoke", "Off vocal").
// Instrumentals show as a CD on the Favorites page, every other version as a vinyl record.
const BY_NAME =
    /\b(instrumental|karaoke|off[\s-]?vocals?|no[\s-]?vocals?|backing[\s-]?track|minus[\s-]?one)\b/i;

export const isInstrumentalVersion = (
    version: Pick<SongVersion, 'label'> & { kind?: null | string },
) =>
    version.kind === undefined
        ? BY_NAME.test(version.label || '')
        : version.kind === 'instrumental';
