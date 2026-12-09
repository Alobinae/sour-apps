import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { generatePath, Link } from 'react-router';

import styles from './sail-favorites.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { isInstrumentalVersion } from '/@/renderer/features/favorites/sail/instrumental';
import { ORIGINAL, type SongVersion } from '/@/renderer/features/sour/versions/versions';
import { AppRoute } from '/@/renderer/router/routes';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem, type Song } from '/@/shared/types/domain-types';

// how far the wheel has to turn for one step (a mouse notch is about 100)
const WHEEL_STEP = 60;
// the pointer has to rest on a card this long before the wheel moves its records (so scrolling past the cards
// still scrolls the page)
const WHEEL_DWELL = 250;

export interface RecordCardProps {
    // the song itself is a favourite (false: only versions of it are hearted)
    favorite: boolean;
    onHeart: (song: Song, version: string, on: boolean) => void;
    onPlay: (song: Song, version: string) => void;
    serverId: string;
    song: Song;
    // the versions of it you hearted, oldest heart first
    versions: SongVersion[];
}

const Disc = ({ cd, serverId, song }: { cd: boolean; serverId: string; song: Song }) => (
    <div className={clsx(styles.disc, cd ? styles.cd : styles.vinyl)}>
        {!cd && (
            <div className={styles.label}>
                <ItemImage
                    className={styles.labelImage}
                    containerClassName={styles.labelImage}
                    id={song.imageId}
                    itemType={LibraryItem.SONG}
                    serverId={serverId}
                    src={song.imageUrl}
                    type="itemCard"
                />
            </div>
        )}
    </div>
);

// (0.17) A favourite song on the Sail Favorites page. When versions of it are hearted, their records peek out
// from under the cover: a vinyl record, or a CD for an instrumental. Rest the pointer on the card and turn the
// mouse wheel (or tap the record that peeks out) to bring a record on top of the cover: the card is then that
// version, and Play plays it.
export const RecordCard = ({
    favorite,
    onHeart,
    onPlay,
    serverId,
    song,
    versions,
}: RecordCardProps) => {
    const ids = [ORIGINAL, ...versions.map((v) => v.id)];
    // a song that isn't a favourite itself starts with its (first) hearted version on top
    const [front, setFront] = useState(favorite || !versions.length ? ORIGINAL : versions[0].id);
    const at = Math.max(0, ids.indexOf(front));
    const count = ids.length;
    const records = count > 1;
    const version = at > 0 ? versions[at - 1] : null;

    const artRef = useRef<HTMLDivElement>(null);
    const wheel = useRef({ lockUntil: 0, since: 0, sum: 0 });
    useEffect(() => {
        const el = artRef.current;
        if (!el || !records) return undefined;
        const enter = () => {
            wheel.current.since = Date.now();
            wheel.current.sum = 0;
        };
        const onWheel = (e: WheelEvent) => {
            const w = wheel.current;
            const now = Date.now();
            if (!w.since || now - w.since < WHEEL_DWELL || e.ctrlKey) return;
            // up: the next record rises over the cover; down: back towards the original
            const dir = e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0;
            const next = at + dir;
            // at either end the page scrolls as usual
            if (!dir || next < 0 || next >= count) return;
            e.preventDefault();
            if (now < w.lockUntil) return;
            w.sum += Math.abs(e.deltaY) * (e.deltaMode === 1 ? 16 : 1);
            if (w.sum < WHEEL_STEP) return;
            w.sum = 0;
            w.lockUntil = now + 220;
            setFront(next === 0 ? ORIGINAL : versions[next - 1].id);
        };
        el.addEventListener('pointerenter', enter);
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => {
            el.removeEventListener('pointerenter', enter);
            el.removeEventListener('wheel', onWheel);
        };
    }, [at, count, records, versions]);

    // where each layer sits: on top (0), peeking out behind it (1, 2), tucked away (3)
    const slot = (i: number) => Math.min(3, (i - at + count) % count);
    const flip = () => setFront(ids[(at + 1) % count]);
    const nextLabel = (() => {
        const i = (at + 1) % count;
        return i === 0 ? 'the original' : `the ${versions[i - 1].label} version`;
    })();

    const albumTo = song.albumId
        ? generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: song.albumId })
        : null;
    const hearted = version ? true : favorite;
    const what = version ? `the ${version.label} version of ${song.name}` : song.name;

    return (
        <div className={styles.card}>
            <div className={clsx(styles.art, records && styles.artRecords)} ref={artRef}>
                <div
                    className={clsx(styles.layer, styles.sleeve)}
                    data-slot={slot(0)}
                    style={{ zIndex: 10 - slot(0) }}
                >
                    <ItemImage
                        className={styles.coverImage}
                        containerClassName={styles.coverImage}
                        id={song.imageId}
                        itemType={LibraryItem.SONG}
                        serverId={serverId}
                        src={song.imageUrl}
                        type="itemCard"
                    />
                </div>
                {versions.map((v, n) => (
                    <div
                        className={styles.layer}
                        data-slot={slot(n + 1)}
                        key={v.id}
                        style={{ zIndex: 10 - slot(n + 1) }}
                    >
                        <Disc cd={isInstrumentalVersion(v)} serverId={serverId} song={song} />
                    </div>
                ))}
                {albumTo ? (
                    <Link
                        aria-label={`Open ${song.album || song.name}`}
                        className={styles.hit}
                        to={albumTo}
                    />
                ) : (
                    <span className={styles.hit} />
                )}
                {records && (
                    <button
                        aria-label={`Show ${nextLabel}`}
                        className={styles.peekHit}
                        onClick={flip}
                        title={`Show ${nextLabel}`}
                        type="button"
                    />
                )}
                <button
                    aria-label={`Play ${what}`}
                    className={styles.play}
                    onClick={() => onPlay(song, front)}
                    title={`Play ${what}`}
                    type="button"
                >
                    <Icon icon="mediaPlay" size="lg" />
                </button>
            </div>
            <div className={styles.foot}>
                <div className={styles.text}>
                    <span className={styles.title} title={song.name}>
                        {song.name}
                    </span>
                    {version ? (
                        <span
                            className={clsx(styles.sub, styles.versionName)}
                            title={version.label}
                        >
                            {version.label}
                        </span>
                    ) : (
                        <span className={styles.sub} title={song.artistName}>
                            {song.artistName}
                        </span>
                    )}
                </div>
                <button
                    aria-label={hearted ? `Unheart ${what}` : `Heart ${what}`}
                    aria-pressed={hearted}
                    className={clsx(styles.heart, hearted && styles.hearted)}
                    onClick={() => onHeart(song, front, !hearted)}
                    title={hearted ? `Unheart ${what}` : `Heart ${what}`}
                    type="button"
                >
                    <Icon fill={hearted ? 'primary' : undefined} icon="favorite" size="md" />
                </button>
            </div>
        </div>
    );
};
