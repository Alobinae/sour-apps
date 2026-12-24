import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { APP_ID } from '/@/renderer/auth/vault';
import { toGroupSong } from '/@/renderer/features/group-play/api/group-play-api';
import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import { dropHeard, pendingHeard } from '/@/renderer/features/hermes-plays/heard';
import { usePlayCountStore } from '/@/renderer/features/hermes-plays/store/play-count.store';
import { useVideoView } from '/@/renderer/features/hermes-video/components/music-video-button';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { sourApi } from '/@/renderer/features/sour/api/sour-api';
import { deviceId } from '/@/renderer/features/sour/components/social';
import { isNativeApp } from '/@/renderer/features/sour/mobile/android';
import { isPodcast } from '/@/renderer/features/sour/podcasts/podcast-id';
import { useStage } from '/@/renderer/features/sour/stage/sour-stage';
import { useMyProfile, useSourStore } from '/@/renderer/features/sour/store/sour.store';
import { heardVersion } from '/@/renderer/features/sour/versions/version-deck';
import {
    loadedVersion,
    ORIGINAL,
    versionOffset,
    versionsOf,
} from '/@/renderer/features/sour/versions/versions';
import { useCurrentServer } from '/@/renderer/store';
import { useAuthStore } from '/@/renderer/store/auth.store';
import {
    subscribeCurrentTrack,
    subscribePlayerStatus,
    usePlayerStoreBase,
} from '/@/renderer/store/player.store';
import { useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { toast } from '/@/shared/components/toast/toast';
import { ServerType } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

// Your profile is your Navidrome account: Sour Player signs in to Hermes Music with the music server login
// (Hermes Music checks it with Navidrome), so every computer you log into gets the same profile. An older
// profile made on this computer joins the account's profile. Then it tells Hermes Music every 15 seconds that
// you're online, what you're listening to and where (for listen along and resume), and which group
// you're in. Songs you hid from your activity are never sent. Every 10 minutes your recent plays
// are shown on your profile.
export const SourPresence = () => {
    const url = useHermesUrl();
    const me = useSourStore((state) => state.me);
    const server = useCurrentServer();
    const account = server?.username?.trim().toLowerCase() || '';
    // the login token the app already uses for the music server (Hermes Music checks it with Navidrome)
    const credential = useAuthStore((state) => state.currentServer?.credential) || '';
    const canLink = !!credential && server?.type !== ServerType.JELLYFIN;
    const warned = useRef('');
    // Group Play and requests use your profile's name, so one Navidrome account is one person everywhere
    const profileName = useMyProfile().data?.name;
    useEffect(() => {
        if (profileName && profileName !== useGroupPlayStore.getState().userName) {
            useGroupPlayStore.getState().actions.setUserName(profileName);
        }
    }, [profileName]);

    useEffect(() => {
        if (!url || !server) return undefined;
        if (!canLink) {
            // Jellyfin logins can't be checked by Hermes Music: a profile just for this computer
            if (!me) {
                const name =
                    useGroupPlayStore.getState().userName.trim() || server.username || 'Listener';
                sourApi
                    .register(url, name)
                    .then((res) => useSourStore.getState().setMe({ id: res.id, key: res.key }))
                    .catch(() => {});
            }
            return undefined;
        }
        if (me && me.account === account) return undefined;
        let stopped = false;
        let retry: ReturnType<typeof setTimeout> | undefined;
        const signIn = () => {
            const before = useSourStore.getState().me;
            sourApi
                .navidrome(url, {
                    credential,
                    // (0.17) one key per app and device on Hermes Music (see auth/vault.ts APP_ID)
                    device: `${APP_ID}:${deviceId()}`,
                    key: before?.key,
                    name: useGroupPlayStore.getState().userName.trim() || server.username,
                    profile: before?.id,
                })
                .then((res) => {
                    // The app can start this twice while it's loading; an answer is still good as
                    // long as nobody else signed in meanwhile (it used to be thrown away, which
                    // could leave Sour features signed out until the next restart)
                    if (useSourStore.getState().me !== before) return;
                    useSourStore
                        .getState()
                        .setMe({ account: res.account, id: res.id, key: res.key });
                    useGroupPlayStore.getState().actions.setUserName(res.profile.name);
                    if (res.merged || (before && !before.account)) {
                        toast.success({
                            message: `Your Sour profile is now tied to your Navidrome account (${res.account}) and works on every computer you sign in to`,
                        });
                    } else if (before && before.id !== res.id) {
                        toast.info({ message: `Signed in to Sour as ${res.profile.name}` });
                    }
                })
                .catch((error: Error) => {
                    if (stopped) return;
                    if (/not found|no such profile|returned 404/i.test(error.message)) {
                        // Hermes Music from before accounts: keep (or make) a profile for this computer
                        if (!before) {
                            const name =
                                useGroupPlayStore.getState().userName.trim() ||
                                server.username ||
                                'Listener';
                            sourApi
                                .register(url, name)
                                .then((res) =>
                                    useSourStore.getState().setMe({ id: res.id, key: res.key }),
                                )
                                .catch(() => {});
                        }
                        return;
                    }
                    if (warned.current !== error.message) {
                        warned.current = error.message;
                        toast.warn({ message: `Sour profile: ${error.message}` });
                    }
                    retry = setTimeout(signIn, 120000);
                });
        };
        signIn();
        return () => {
            stopped = true;
            if (retry) clearTimeout(retry);
        };
        // me?.account / me?.id are what matter; the whole object changes on every key refresh
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [account, canLink, credential, me?.account, me?.id, server?.id, url]);

    // Navidrome admins get the admin extras: ask Hermes Music to check (once per start and account)
    const queryClient = useQueryClient();
    const checked = useRef('');
    useEffect(() => {
        if (!url || !me || !canLink || !me.account || me.account !== account) return;
        const key = `${url}|${me.id}|${me.account}`;
        if (checked.current === key) return;
        checked.current = key;
        sourApi
            .navidromeCheck(url, me, credential)
            .then(() => queryClient.invalidateQueries({ queryKey: ['sour-me', url] }))
            .catch(() => {}); // older Hermes Music: no admin extras
    }, [account, canLink, credential, me, queryClient, url]);

    useEffect(() => {
        if (!url || !me) return undefined;
        let hidden: string[] = [];
        // read through the shared cache (useMyProfile keeps it fresh while it is shown)
        const refreshHidden = () =>
            queryClient
                .fetchQuery({
                    queryFn: () => sourApi.me(url, me),
                    queryKey: ['sour-me', url, me.id],
                    retry: false,
                    staleTime: 60000,
                })
                .then((p) => {
                    hidden = p.custom?.hiddenSongs ?? [];
                })
                .catch(() => {});
        refreshHidden();
        const beat = () => {
            const player = usePlayerStoreBase.getState();
            const song = player.getCurrentSong();
            // podcast episodes aren't shared as songs (they'd count as plays in the stats)
            const shown = song && !hidden.includes(song.id) && !isPodcast(song) ? song : null;
            const group = useGroupPlayStore.getState().state;
            // songs heard past halfway since the last report (Sour Shop points), kept until Hermes has them
            const heard = pendingHeard();
            // (0.16) the version of the song you hear: friends listening along get the same one
            const hearing = shown ? heardVersion() : ORIGINAL;
            sourApi
                .presence(url, me, {
                    // who you're listening along with (they see you riding along)
                    alongWith: useSourStore.getState().listenAlong,
                    device: deviceId(),
                    group: group && !group.ended ? { code: group.code, name: group.name } : null,
                    heard,
                    // listen along copies these (a sped up song used to drift and stutter for friends)
                    karaoke:
                        useStage.getState().open &&
                        useSourStore.getState().look.lyricStyle === 'karaoke',
                    listening: shown ? toGroupSong(shown) : null,
                    // shown to friends: "on their phone"
                    on: isNativeApp() ? 'phone' : 'computer',
                    playing: player.player.status === PlayerStatus.PLAYING,
                    position: useTimestampStoreBase.getState().timestamp,
                    // private session: Hermes counts nothing and friends see nothing playing
                    private: useSourStore.getState().privateSession,
                    speed: player.player.speed || 1,
                    // for the listening clock (the hour here, not the Umbrel's)
                    tz: new Date().getTimezoneOffset(),
                    version: hearing !== ORIGINAL ? hearing : null,
                    // watching the video in the Stage (friends listening along see it too)
                    video: useStage.getState().open && useVideoView.getState().view === 'video',
                    // positions are in your player's own version's timeline: how far that is from the original's
                    vshift: shown
                        ? versionOffset(versionsOf(shown), loadedVersion(shown._uniqueId))
                        : 0,
                })
                .then(() => {
                    if (heard.length) dropHeard(heard);
                })
                .catch((error: Error) => {
                    // Hermes Music was reset or this is a different one: sign in again (unless this
                    // computer already switched profiles, e.g. it just joined its Navidrome account)
                    if (
                        /unknown profile/.test(error.message) &&
                        useSourStore.getState().me?.id === me.id
                    )
                        useSourStore.getState().setMe(null);
                });
        };
        // your last plays on your profile (merged into the latest profile so nothing else is lost)
        const publishRecent = async () => {
            const plays = Object.values(usePlayCountStore.getState().plays)
                .filter((p) => !hidden.includes(p.id))
                .sort((a, b) => b.last - a.last)
                .slice(0, 10)
                .map((p) => ({
                    album: p.album,
                    artist: p.artist,
                    duration: p.duration ?? 0,
                    id: p.id,
                    imageId: p.imageId,
                    title: p.name,
                }));
            if (!plays.length) return;
            const profile = await sourApi.me(url, me).catch(() => null);
            if (!profile) return;
            const before = (profile.custom?.recentPlays ?? []).map((s) => s.id).join();
            if (before === plays.map((s) => s.id).join()) return;
            await sourApi
                .update(url, me, { custom: { ...profile.custom, recentPlays: plays } })
                .catch(() => {});
        };
        beat();
        const timer = setInterval(beat, 15000);
        // friends see a new song (or a pause) right away, not at the next beat. After 2 s, so songs you skip
        // past don't count as played
        let soon: ReturnType<typeof setTimeout> | undefined;
        const beatSoon = () => {
            clearTimeout(soon);
            soon = setTimeout(beat, 2000);
        };
        const offTrack = subscribeCurrentTrack(beatSoon);
        const offStatus = subscribePlayerStatus(beatSoon);
        const hiddenTimer = setInterval(refreshHidden, 120000);
        const recentTimer = setInterval(publishRecent, 10 * 60000);
        return () => {
            clearInterval(timer);
            clearTimeout(soon);
            offTrack();
            offStatus();
            clearInterval(hiddenTimer);
            clearInterval(recentTimer);
        };
    }, [me, queryClient, url]);

    return null;
};
