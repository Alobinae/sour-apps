import { useEffect } from 'react';

import styles from './request.module.css';

import { isPhoneUi } from '/@/renderer/components/item-list/item-table-list/phone-columns';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { MusicVideoTools } from '/@/renderer/features/hermes-request/components/request-button';
import { RequestFeed } from '/@/renderer/features/hermes-request/components/request-feed';
import {
    RequestHelp,
    SmartRequestBox,
    useRequestIntent,
} from '/@/renderer/features/hermes-request/components/smart-request-box';
import { openVideoWall } from '/@/renderer/features/hermes-video/components/music-video-button';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { FindSong } from '/@/renderer/features/sour/components/extras10';
import { usePlayerSong } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';

// Request music (0.17, a page; the phones' Request tab): one box for links and songs, then the latest
// requests with their covers and how they're going. Below, folded away: finding a song by its words, and
// (for now) the music video tools.

const RequestRoute = () => {
    const url = useHermesUrl();
    const playing = !!usePlayerSong();
    const intent = useRequestIntent((s) => s.at);
    const versionOf = useRequestIntent((s) => s.versionOf);
    // the song a version was asked for counts once: coming back to the page starts afresh
    useEffect(() => () => useRequestIntent.setState({ versionOf: undefined }), []);
    return (
        <NativeScrollArea>
            <div className={styles.page}>
                <header className={styles.head}>
                    <div className={styles.headText}>
                        <h1 className={styles.title}>Request music</h1>
                        <span className={styles.sub}>
                            Hermes Music downloads it into the library: it shows up after the next
                            scan.
                        </span>
                    </div>
                    {url && <RequestHelp />}
                </header>
                {!url ? (
                    <div className={styles.empty}>
                        Requests go to Hermes Music. Add its address in Settings &gt; General &gt;
                        Music videos first.
                    </div>
                ) : (
                    <>
                        <SmartRequestBox
                            autoFocus={!isPhoneUi()}
                            key={intent}
                            versionOf={versionOf}
                        />
                        <RequestFeed />
                        <details className={styles.fold}>
                            <summary>
                                <Icon icon="search" />
                                Can&apos;t remember the name?
                            </summary>
                            <div className={styles.foldBody}>
                                <FindSong />
                            </div>
                        </details>
                        <details className={styles.fold}>
                            <summary>
                                <Icon icon="musicVideo" />
                                Music video tools
                            </summary>
                            <div className={styles.foldBody}>
                                {playing ? (
                                    <MusicVideoTools />
                                ) : (
                                    <span className={styles.sub}>
                                        Play a song first: these work on the song that&apos;s
                                        playing.
                                    </span>
                                )}
                                <button
                                    className={styles.pill}
                                    onClick={openVideoWall}
                                    type="button"
                                >
                                    <Icon icon="tv" />
                                    Video wall
                                </button>
                            </div>
                        </details>
                    </>
                )}
            </div>
        </NativeScrollArea>
    );
};

export default RequestRoute;
