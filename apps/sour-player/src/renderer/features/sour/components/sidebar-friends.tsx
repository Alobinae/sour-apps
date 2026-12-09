import { useState } from 'react';
import { useNavigate } from 'react-router';

import styles from './sidebar-friends.module.css';

import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { type SourProfile, timeAgo } from '/@/renderer/features/sour/api/sour-api';
import { openProfile, ProfileAvatar, SongCover } from '/@/renderer/features/sour/components/people';
import { nameColor } from '/@/renderer/features/sour/components/profile-bits';
import { ProfileHover } from '/@/renderer/features/sour/components/profile-extras';
import { openSourStudio } from '/@/renderer/features/sour/components/sour-studio';
import { useBotAccess } from '/@/renderer/features/sour/discord-bot/bot-api';
import { toggleStage } from '/@/renderer/features/sour/stage/sour-stage';
import { useSourProfiles, useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { AppRoute } from '/@/renderer/router/routes';
import { Accordion } from '/@/shared/components/accordion/accordion';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';

// Left sidebar, under the playlists: what the people you know are listening to right now
// (Spotify's friend activity). Click someone to open their profile.
export const SidebarFriends = () => {
    const url = useHermesUrl();
    const me = useSourStore((state) => state.me);
    const profiles = useSourProfiles();
    const [showOffline, setShowOffline] = useState(false);
    const close = useSourStore((state) => state.closeFriends ?? []);

    if (!url) return null;

    const others = (profiles.data ?? [])
        .filter((p) => p.id !== me?.id)
        .sort((a, b) => Number(close.includes(b.id)) - Number(close.includes(a.id)));
    const online = others.filter((p) => p.online);
    const offline = others.filter((p) => !p.online);

    const row = (p: SourProfile) => (
        <ProfileHover key={p.id} profile={p}>
            <button
                className={p.online ? styles.row : styles.rowOffline}
                onClick={() => openProfile(p)}
                type="button"
            >
                <ProfileAvatar online={p.online} profile={p} size={32} />
                <div className={styles.text}>
                    <Text fw={600} size="sm" style={{ color: nameColor(p) }} truncate>
                        {p.name}
                    </Text>
                    {p.online && p.listening ? (
                        <>
                            <Text isMuted size="xs" truncate>
                                {p.playing ? '' : 'Paused - '}
                                {p.listening.title}
                            </Text>
                            <Text isMuted size="xs" truncate>
                                {p.tv ? `Sour Player TV - ${p.tv.event}` : p.listening.artist}
                            </Text>
                        </>
                    ) : (
                        <Text isMuted size="xs" truncate>
                            {p.online ? p.status || 'Online' : timeAgo(p.lastSeen)}
                        </Text>
                    )}
                </div>
                {p.online && p.listening && <SongCover size={34} song={p.listening} />}
            </button>
        </ProfileHover>
    );

    return (
        <Accordion.Item value="friends">
            <Accordion.Control>
                <Text fw={500} variant="secondary">
                    Friend activity
                </Text>
            </Accordion.Control>
            <Accordion.Panel>
                {online.map(row)}
                {!online.length && (
                    <Text className={styles.empty} isMuted size="xs">
                        Nobody else is listening right now.
                    </Text>
                )}
                {!!offline.length && (
                    <>
                        <button
                            className={styles.toggle}
                            onClick={() => setShowOffline((v) => !v)}
                            type="button"
                        >
                            <Icon icon={showOffline ? 'arrowDownS' : 'arrowRightS'} />
                            Offline ({offline.length})
                        </button>
                        {showOffline && offline.map(row)}
                    </>
                )}
            </Accordion.Panel>
        </Accordion.Item>
    );
};

// Left sidebar: Sour Player's own pages (v2 and Classic looks; the v0.10 look moves them to the top row,
// the Albums page and the player bar). All four are the same kind of row, so the icons line up.
export const SidebarSour = () => {
    const navigate = useNavigate();
    const bot = useBotAccess();
    const row = (icon: string, label: string, onClick: () => void) => (
        <button className={styles.link} onClick={onClick} type="button">
            <Icon icon={icon as 'grid'} size="lg" />
            {label}
        </button>
    );
    return (
        <Accordion.Item value="sour">
            <Accordion.Control>
                <Text fw={500} variant="secondary">
                    Sour
                </Text>
            </Accordion.Control>
            <Accordion.Panel>
                {row('partyPopper', 'Sour Hub', () => navigate(AppRoute.SOUR_HUB))}
                {row('gift', 'Shop', () => navigate(AppRoute.SOUR_SHOP))}
                {row('grid', 'Sour Library', () => navigate(AppRoute.SOUR_LIBRARY))}
                {row('sparkles', 'Sour Stage', () => toggleStage(true))}
                {row('palette', 'Sour Studio', () => window.setTimeout(openSourStudio, 320))}
                {bot && row('bot', 'Discord Bot', () => navigate(AppRoute.SOUR_DISCORD_BOT))}
            </Accordion.Panel>
        </Accordion.Item>
    );
};

// The v0.10 look (and Simple mode) have no Sour section: the Discord Bot gets a small one of its own, only
// for the people allowed to use it
export const SidebarBotOnly = () => {
    const navigate = useNavigate();
    if (!useBotAccess()) return null;
    return (
        <Accordion.Item value="sour">
            <Accordion.Control>
                <Text fw={500} variant="secondary">
                    Sour
                </Text>
            </Accordion.Control>
            <Accordion.Panel>
                <button
                    className={styles.link}
                    onClick={() => navigate(AppRoute.SOUR_DISCORD_BOT)}
                    type="button"
                >
                    <Icon icon="bot" size="lg" />
                    Discord Bot
                </button>
            </Accordion.Panel>
        </Accordion.Item>
    );
};
