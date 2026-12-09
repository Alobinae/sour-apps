import clsx from 'clsx';

import bar from './stage-bar.module.css';

import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { MobileFullscreenPlayerBottomControls } from '/@/renderer/features/player/components/mobile-fullscreen-player-bottom-controls';
import { MobileFullscreenPlayerControls } from '/@/renderer/features/player/components/mobile-fullscreen-player-controls';
import { MobileFullscreenPlayerProgress } from '/@/renderer/features/player/components/mobile-fullscreen-player-progress';
import { avatarUrl } from '/@/renderer/features/sour/api/sour-api';
import { openProfile } from '/@/renderer/features/sour/components/people';
import { hue, ProfileAvatar } from '/@/renderer/features/sour/components/profile-bits';
import { PhoneVolume } from '/@/renderer/features/sour/mobile/phone-tabs';
import {
    setStageMode,
    type StageMode,
    useSoulPlay,
} from '/@/renderer/features/sour/stage/stage-look';
import { toggleStage } from '/@/renderer/features/sour/stage/stage-store';
import {
    useMyProfile,
    useSourProfiles,
    useSourStore,
} from '/@/renderer/features/sour/store/sour.store';
import {
    SourVisualizer,
    VISUALIZER_STYLES,
} from '/@/renderer/features/sour/visualizer/sour-visualizer';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerSong } from '/@/renderer/store';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { LibraryItem } from '/@/shared/types/domain-types';

// The Stage's dock: the visualizer strip (Lyrics mode), friends on the same song and "Next: ... in 0:12" - and on
// phones the player's own buttons, since the Stage is the full screen player there.

export const fmt = (s: number) => {
    const v = Math.max(0, Math.floor(s));
    return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
};

// the visualizer the Stage draws: your pick, or the lemon bars for a perk look you don't have (once your profile
// is known), and the looks you can pick from
export const useStageVisualizer = () => {
    const chosen = useSourStore((s) => s.look.visualizer);
    const myProfile = useMyProfile().data;
    const perks = myProfile?.perks ?? [];
    const perk = VISUALIZER_STYLES.find((v) => v.id === chosen)?.perk;
    const style = perk && myProfile && !perks.includes(perk) ? 'bars' : chosen;
    const choices = VISUALIZER_STYLES.filter((v) => !v.perk || perks.includes(v.perk)).map((v) => ({
        id: v.id,
        label: v.label,
    }));
    return { choices, style };
};

// friends playing the same song, and who orbits the cover in the Group orbit visualizer (the group, or them)
export const useStagePeople = () => {
    const song = usePlayerSong();
    const me = useSourStore((s) => s.me);
    const hermes = useHermesUrl();
    const profiles = useSourProfiles().data ?? [];
    const group = useGroupPlayStore((s) => s.state);
    const sameSong = profiles.filter(
        (p) => p.id !== me?.id && p.online && p.listening?.id === song?.id,
    );
    const orbit = (
        group && !group.ended
            ? group.members.map((m) => ({ id: m.profile, name: m.name }))
            : sameSong.map((p) => ({ id: p.id, name: p.name }))
    ).map((m) => {
        const prof = profiles.find((p) => p.id === m.id);
        return {
            color: `hsl(${hue(m.name)} 60% 50%)`,
            image: prof ? avatarUrl(hermes, prof) : null,
            name: m.name,
        };
    });
    return { orbit, sameSong };
};

export const StageViz = ({
    className,
    color,
    cover,
}: {
    className?: string;
    color: string;
    cover?: null | string;
}) => {
    const { style } = useStageVisualizer();
    const { orbit } = useStagePeople();
    const soulPlay = useSoulPlay((s) => s.on);
    return (
        <div aria-hidden className={clsx(bar.viz, className)} data-viz={style}>
            <SourVisualizer
                colors={[color]}
                coverUrl={cover}
                people={orbit}
                soulPlay={soulPlay}
                style={style}
            />
        </div>
    );
};

// "Next: Song in 0:12", in the last 15 seconds of a song
const NextUp = () => {
    const duration = usePlayerSong()?.duration ?? 0;
    const next = usePlayerStoreBase((s) => s.getPlayerData().nextSong?.name);
    const left = useTimestampStoreBase((s) => {
        const r = duration / 1000 - s.timestamp;
        return r > 0 && r <= 15 ? Math.ceil(r) : 0;
    });
    if (!next || !left) return null;
    return (
        <span className={bar.countdown}>
            Next: <b>{next}</b> in {fmt(left)}
        </span>
    );
};

// friends on the same song (tap one for their profile) and the next song's countdown
export const StageInfo = ({ className }: { className?: string }) => {
    const { sameSong } = useStagePeople();
    return (
        <div className={clsx(bar.info, className)}>
            {sameSong.length > 0 ? (
                <span className={bar.friends}>
                    {sameSong.slice(0, 5).map((p) => (
                        <button
                            className={bar.friend}
                            key={p.id}
                            onClick={() => openProfile(p)}
                            title={`${p.name} is playing this too`}
                            type="button"
                        >
                            <ProfileAvatar profile={p} size={28} />
                        </button>
                    ))}
                    <span className={bar.muted}>also listening</span>
                </span>
            ) : (
                <span />
            )}
            <NextUp />
        </div>
    );
};

// phones: progress, the big buttons, volume, and shuffle / repeat / queue / lyrics / the song's menu
const PhoneControls = ({ mode }: { mode: StageMode }) => {
    const song = usePlayerSong();
    return (
        <div className={bar.phoneControls}>
            <MobileFullscreenPlayerProgress currentSong={song} />
            <MobileFullscreenPlayerControls currentSong={song} />
            <PhoneVolume />
            <MobileFullscreenPlayerBottomControls
                isLyricsActive={mode === 'lyrics'}
                isQueueActive={false}
                onToggleContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!song) return;
                    ContextMenuController.call({
                        cmd: { items: [song], type: LibraryItem.SONG },
                        event: e,
                    });
                }}
                onToggleLyrics={() => setStageMode(mode === 'lyrics' ? 'cover' : 'lyrics')}
                onToggleQueue={() => {
                    toggleStage(false);
                    window.location.hash = AppRoute.NOW_PLAYING;
                }}
            />
        </div>
    );
};

export const StageDock = ({
    color,
    cover,
    mode,
    phone,
}: {
    color: string;
    cover?: null | string;
    mode: StageMode;
    phone: boolean;
}) => {
    // Video mode on a computer: the video's caption carries the friends and the countdown
    if (mode === 'video' && !phone) return null;
    return (
        <footer className={clsx(bar.dock, { [bar.dockPhone]: phone })} data-mode={mode}>
            {mode === 'lyrics' && !phone && (
                <StageViz className={bar.dockViz} color={color} cover={cover} />
            )}
            {phone && <PhoneControls mode={mode} />}
            <StageInfo />
        </footer>
    );
};
