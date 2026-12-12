import { openModal } from '@mantine/modals';
import clsx from 'clsx';
import { useEffect, useState } from 'react';

import styles from './sour-studio.module.css';

import { Customize } from '/@/renderer/features/sour/components/customize';
import { fontFamily, SOUR_FONTS } from '/@/renderer/features/sour/fonts';
import {
    AppSizePicker,
    IconSetPicker,
    LookPicker,
} from '/@/renderer/features/sour/sail/look-picker';
import { drawAppIcon, ICON_PACKS } from '/@/renderer/features/sour/skins/app-icon';
import { setCitrusMode } from '/@/renderer/features/sour/skins/citrus-mode';
import { currentHoliday, HOLIDAY_LIST } from '/@/renderer/features/sour/skins/holidays';
import {
    type BarVisualizerStyle,
    type SourLook,
    useMyProfile,
    useSourStore,
    useUi,
} from '/@/renderer/features/sour/store/sour.store';
import {
    BAR_STYLES,
    SourVisualizer,
    VISUALIZER_STYLES,
} from '/@/renderer/features/sour/visualizer/sour-visualizer';
import { V10_STYLES, type V10Style } from '/@/renderer/features/sour/visualizer/v10-scenes';
import { useCustomThemes } from '/@/renderer/store/custom-themes.store';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { THEME_DATA } from '/@/renderer/themes/use-app-theme';
import { fontOptions } from '/@/renderer/types/fonts';
import { CITRUS } from '/@/shared/citrus';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { Tabs } from '/@/shared/components/tabs/tabs';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { getAppTheme } from '/@/shared/themes/app-theme';
import { FontType } from '/@/shared/types/types';

const LookSwitch = ({
    description,
    id,
    label,
}: {
    description: string;
    id: keyof SourLook;
    label: string;
}) => {
    const value = useSourStore((s) => s.look[id]);
    const setLook = useSourStore((s) => s.setLook);
    return (
        <Switch
            checked={!!value}
            description={description}
            label={label}
            onChange={(e) => setLook({ [id]: e.currentTarget.checked } as Partial<SourLook>)}
        />
    );
};

// every theme, in groups: Sour skins, holiday skins, Hermes, the classic Feishin themes and your own
const SkinGrid = ({ items }: { items: { label: string; value: string }[] }) => {
    const theme = useSettingsStore((s) => s.general.theme);
    const setSettings = useSettingsStore((s) => s.actions.setSettings);
    return (
        <div className={styles.grid}>
            {items.map((t) => {
                const c = getAppTheme(t.value).colors ?? {};
                return (
                    <button
                        className={clsx(styles.skin, { [styles.active]: theme === t.value })}
                        key={t.value}
                        onClick={() =>
                            setSettings({
                                general: { followSystemTheme: false, theme: t.value },
                            })
                        }
                        style={{
                            background: String(c.background),
                            color: String(c.foreground),
                        }}
                        type="button"
                    >
                        <span className={styles.swatches}>
                            <i style={{ background: String(c.primary) }} />
                            <i style={{ background: String(c.surface) }} />
                            <i style={{ background: String(c['background-alternate']) }} />
                        </span>
                        <span className={styles.skinName}>
                            {t.label.replace(/^Sour /, '').replace(/ \(holiday\)$/, '')}
                        </span>
                    </button>
                );
            })}
        </div>
    );
};

const Skins = () => {
    const custom = useCustomThemes()
        .filter((t) => !t.error)
        .map((t) => ({ label: t.label, value: t.id }));
    const holiday = (t: { label: string }) => t.label.endsWith('(holiday)');
    const groups: Array<[string, { label: string; value: string }[]]> = [
        ['Sour skins', THEME_DATA.filter((t) => t.label.startsWith('Sour ') && !holiday(t))],
        ['Holiday skins', THEME_DATA.filter(holiday)],
        ['Hermes', THEME_DATA.filter((t) => t.label.startsWith('Hermes '))],
        [
            'Classic themes',
            THEME_DATA.filter((t) => !/^(Sour|Hermes) /.test(t.label)).sort((a, b) =>
                a.label.localeCompare(b.label),
            ),
        ],
        ['Your themes', custom],
    ];
    return (
        <Stack gap="sm">
            <Text isMuted size="sm">
                Click one to wear it. Holiday skins also switch on by themselves (Holidays tab).
            </Text>
            {groups
                .filter(([, items]) => items.length)
                .map(([title, items]) => (
                    <Stack gap={6} key={title}>
                        <Text fw={700} size="sm">
                            {title}
                        </Text>
                        <SkinGrid items={items} />
                    </Stack>
                ))}
        </Stack>
    );
};

const Holidays = () => {
    const now = currentHoliday();
    return (
        <Stack gap="sm">
            <LookSwitch
                description="Skins, falling snow, bats, hearts and friends, a greeting and a holiday app icon. Your own theme comes back after each holiday."
                id="holidays"
                label="Holiday skins and decorations"
            />
            <div className={styles.list}>
                {HOLIDAY_LIST.map((h) => (
                    <div
                        className={clsx(styles.row, { [styles.now]: now?.id === h.id })}
                        key={h.id}
                    >
                        <span className={styles.emoji}>{h.emoji}</span>
                        <span className={styles.grow}>{h.name}</span>
                        <Text isMuted size="xs">
                            {now?.id === h.id ? 'on now' : h.particles}
                        </Text>
                    </div>
                ))}
            </div>
            <Text isMuted size="sm">
                Your birthday (set it in your profile) gets confetti all day.
            </Text>
        </Stack>
    );
};

const Visualizers = () => {
    const current = useSourStore((s) => s.look.visualizer);
    const barStyle = useSourStore((s) => s.look.barStyle) ?? 'bars';
    const setLook = useSourStore((s) => s.setLook);
    const perks = useMyProfile().data?.perks ?? [];
    const mix = useSourStore((s) => s.look.vizMix) ?? ['aurora', 'constellations'];
    return (
        <Stack gap="sm">
            <LookSwitch
                description="A small visualizer strip next to the controls and in the mini player."
                id="barVisualizer"
                label="Visualizer in the player bar"
            />
            <SegmentedControl
                data={BAR_STYLES.map((v) => ({ label: v.label, value: v.id }))}
                onChange={(v) => setLook({ barStyle: v as BarVisualizerStyle })}
                value={barStyle}
            />
            <div className={styles.grid}>
                {VISUALIZER_STYLES.filter((v) => !v.perk || perks.includes(v.perk)).map((v) => (
                    <button
                        className={clsx(styles.viz, { [styles.active]: current === v.id })}
                        key={v.id}
                        onClick={() => setLook({ visualizer: v.id })}
                        type="button"
                    >
                        <div className={styles.vizCanvas}>
                            <SourVisualizer style={v.id} />
                        </div>
                        <span>{v.label}</span>
                    </button>
                ))}
            </div>
            {current === 'mix' && (
                <Group gap="xs" grow>
                    {[0, 1].map((i) => (
                        <Select
                            data={V10_STYLES.map((v) => ({ label: v.label, value: v.id }))}
                            key={i}
                            label={i ? 'On top' : 'Underneath'}
                            onChange={(v) => {
                                if (!v) return;
                                const next = [...mix] as typeof mix;
                                next[i] = v as V10Style;
                                setLook({ vizMix: next });
                            }}
                            value={mix[i]}
                        />
                    ))}
                </Group>
            )}
            <Text isMuted size="sm">
                The big one lives in the Sour Stage (full screen now playing).
            </Text>
        </Stack>
    );
};

const Layout = () => {
    const look = useSourStore((s) => s.look);
    const setLook = useSourStore((s) => s.setLook);
    // (0.17) Sail has its own floating player and no sidebar: those two options are for the older looks
    const sail = useUi() === 'sail';
    return (
        <Stack gap="md">
            <Stack gap={4}>
                <Text fw={600} size="sm">
                    App look
                </Text>
                <LookPicker />
            </Stack>
            <IconSetPicker />
            <AppSizePicker />
            {sail ? (
                <Text isMuted size="xs">
                    Sail has its own floating player and a shelf instead of the sidebar, so the
                    player bar and sidebar options are only in the older looks.
                </Text>
            ) : (
                <Stack gap={4}>
                    <Text fw={600} size="sm">
                        Player bar
                    </Text>
                    <SegmentedControl
                        data={[
                            { label: 'Classic', value: 'classic' },
                            { label: 'Floating', value: 'floating' },
                        ]}
                        onChange={(v) => setLook({ barLayout: v as SourLook['barLayout'] })}
                        value={look.barLayout}
                    />
                </Stack>
            )}
            <Stack gap={4}>
                <Text fw={600} size="sm">
                    Corners
                </Text>
                <SegmentedControl
                    data={[
                        { label: 'Sharp', value: 'sharp' },
                        { label: 'Normal', value: 'normal' },
                        { label: 'Extra round', value: 'round' },
                    ]}
                    onChange={(v) => setLook({ corners: v as SourLook['corners'] })}
                    value={look.corners}
                />
            </Stack>
            <Stack gap={4}>
                <Text fw={600} size="sm">
                    Spacing
                </Text>
                <Slider
                    defaultValue={look.density}
                    label={(v) => (v < 0.95 ? 'Compact' : v > 1.05 ? 'Cozy' : 'Normal')}
                    max={1.25}
                    min={0.8}
                    onChangeEnd={(v) => setLook({ density: v })}
                    step={0.05}
                />
            </Stack>
            {!sail && (
                <LookSwitch
                    description="Swap the sidebar to the right side."
                    id="sidebarRight"
                    label="Sidebar on the right"
                />
            )}
            <LookSwitch
                description="See-through menus and popups."
                id="glass"
                label="Glass menus"
            />
            <LookSwitch
                description="A little lemon instead of the arrow."
                id="cursor"
                label="Lemon cursor"
            />
            <LookSwitch
                description="Buttons squish a little when pressed."
                id="pressFx"
                label="Press animations"
            />
            <LookSwitch
                description="Album covers fade in instead of popping."
                id="fadeCovers"
                label="Fade in covers"
            />
            <LookSwitch
                description="Turns off animations and the holiday bits."
                id="reducedMotion"
                label="Reduce motion"
            />
        </Stack>
    );
};

// (0.16) Citrus Player is a mode of this app now: the lighter set-up, with its name and icon. Switching
// restarts the app's page (each mode keeps the look it had).
const CitrusSwitch = () => {
    const [busy, setBusy] = useState(false);
    return (
        <div className={styles.citrus}>
            <span aria-hidden className={styles.citrusEmoji}>
                {CITRUS ? '\u{1F34B}' : '\u{1F34A}'}
            </span>
            <div className={styles.citrusText}>
                <Text fw={700} size="sm">
                    {CITRUS ? 'Citrus mode is on' : 'Citrus mode'}
                </Text>
                <Text isMuted size="xs">
                    {CITRUS
                        ? 'The lighter set-up. Switch back for the full look: animations, visualizers and bigger pictures.'
                        : 'Lighter and faster, for slower computers and phones: the plain look, no animations, smaller pictures, and Citrus Player\u2019s name and icon.'}{' '}
                    The app restarts.
                </Text>
            </div>
            <Button
                disabled={busy}
                onClick={() => {
                    setBusy(true);
                    setCitrusMode(!CITRUS);
                }}
                size="compact-sm"
                variant={CITRUS ? 'default' : 'filled'}
            >
                {CITRUS ? 'Switch to Sour Player' : 'Switch to Citrus'}
            </Button>
        </div>
    );
};

const Fonts = () => {
    const font = useSettingsStore((s) => s.font);
    const setSettings = useSettingsStore((s) => s.actions.setSettings);
    const perks = useMyProfile().data?.perks ?? [];
    return (
        <Stack gap="sm">
            <Select
                data={fontOptions(perks, font.builtIn)}
                description="The font for the whole app."
                label="App font"
                onChange={(v) =>
                    v && setSettings({ font: { builtIn: v, type: FontType.BUILT_IN } })
                }
                value={font.type === FontType.BUILT_IN ? font.builtIn : null}
            />
            <Text isMuted size="sm">
                Fonts for your name (profile editor) and your playlist titles (playlist Theme
                button):
            </Text>
            <div className={styles.fonts}>
                {SOUR_FONTS.filter((f) => !f.perk || perks.includes(f.id)).map((f) => (
                    <div className={styles.fontRow} key={f.id}>
                        <span
                            className={styles.fontSample}
                            style={{ fontFamily: fontFamily(f.id) }}
                        >
                            Sour Player
                        </span>
                        <Text isMuted size="xs">
                            {f.label}
                        </Text>
                    </div>
                ))}
            </div>
        </Stack>
    );
};

const Icons = () => {
    const pack = useSourStore((s) => s.look.iconPack);
    const setLook = useSourStore((s) => s.setLook);
    const [previews, setPreviews] = useState<Record<string, string>>({});
    useEffect(() => {
        let alive = true;
        Promise.all(
            ICON_PACKS.map(
                async (p) => [p.id, await drawAppIcon(p.id, null, p.id === 'pixel')] as const,
            ),
        )
            .then((list) => {
                if (alive)
                    setPreviews(
                        Object.fromEntries(list.filter(([, v]) => v)) as Record<string, string>,
                    );
            })
            .catch(() => {});
        return () => {
            alive = false;
        };
    }, []);
    return (
        <Stack gap="sm">
            <Text isMuted size="sm">
                The icon in your taskbar or dock (desktop app). Holidays add a little emoji to it.
            </Text>
            <div className={styles.grid}>
                {ICON_PACKS.map((p) => (
                    <button
                        className={clsx(styles.icon, { [styles.active]: pack === p.id })}
                        key={p.id}
                        onClick={() => setLook({ iconPack: p.id })}
                        type="button"
                    >
                        {previews[p.id] ? (
                            <img alt="" src={previews[p.id]} />
                        ) : (
                            <span className={styles.iconBlank} />
                        )}
                        <span>{p.label}</span>
                    </button>
                ))}
            </div>
        </Stack>
    );
};

const Extras = () => {
    // (0.17) Sail has its own app background (Customize): the old drift's switch is for the older looks
    const sail = useUi() === 'sail';
    return (
        <Stack gap="md">
            <LookSwitch
                description="Loading spinners become a spinning lemon."
                id="lemonLoader"
                label="Lemon loading spinner"
            />
            <LookSwitch
                description="A short lemon splash while Sour Player opens."
                id="splash"
                label="Splash screen"
            />
            <LookSwitch
                description="A short jingle when Sour Player opens."
                id="startupSound"
                label="Startup sound"
            />
            <LookSwitch
                description="The accent colour changes every day (the same for everyone)."
                id="dailyTheme"
                label="Colour of the day"
            />
            <LookSwitch
                description="The accent follows the cover of the song that's playing."
                id="albumAccent"
                label="Accent from the album"
            />
            {!sail && (
                <LookSwitch
                    description="A slow gradient in the album colours behind the pages."
                    id="animatedBackground"
                    label="Animated background"
                />
            )}
            <LookSwitch
                description="Pop-ups when friends join your group, send you songs and more."
                id="socialToasts"
                label="Friend pop-ups"
            />
            <LookSwitch
                description="Hover a cover in Sour Player's own lists for a second to hear a bit of it."
                id="hoverPreview"
                label="Hover previews"
            />
            <LookSwitch
                description="When the queue runs out, 10 songs like the last one are added so the music doesn't stop. Off by default; Auto DJ (Settings > Playback) does this too."
                id="keepPlayingOn"
                label="Keep playing"
            />
            <LookSwitch
                description="A small pop-up with the next song a few seconds before this one ends."
                id="upNext"
                label="Up next heads-up"
            />
        </Stack>
    );
};

// everything you can change in the Studio, for the search box
const STUDIO_INDEX: [string, string][] = [
    ['skin theme colours', 'skins'],
    ['holiday skins snow bats halloween christmas', 'holidays'],
    ['visualizer player bar strip mix', 'visualizer'],
    ['app look sail bubble liquid new v2 classic older looks player bar corners', 'layout'],
    ['pixel icons line icons icon set drawings', 'layout'],
    ['app size zoom bigger smaller scale big screen 4k', 'layout'],
    ['font app font name font playlist font', 'fonts'],
    ['app icon icon pack', 'icon'],
    ['theme builder colours accent', 'customize'],
    ['cursor lemon big', 'customize'],
    ['click sounds', 'customize'],
    ['icons thin bold colour', 'customize'],
    ['opens on start page', 'customize'],
    ['heading font lyrics font', 'customize'],
    ['sidebar right left', 'customize'],
    ['density compact', 'customize'],
    ['stage background picture', 'customize'],
    [
        'app background backdrop wallpaper glow now playing tide dots dusk your picture plain',
        'customize',
    ],
    ['share setup code', 'customize'],
    ['dock morph parallax poster gallery time of day', 'customize'],
    ['crossfade mood widget desktop', 'customize'],
    ['start with the computer autostart', 'customize'],
    ['ctrl alt r quick request', 'customize'],
    ['low power battery', 'customize'],
    ['high contrast text size accessibility', 'customize'],
    ['stage layout lyrics only cover only credits', 'customize'],
    ['quiet hours', 'customize'],
    ['hover previews keep playing up next splash', 'extras'],
];
const STUDIO_TABS: Record<string, string> = {
    customize: 'Customize',
    extras: 'Extras',
    fonts: 'Fonts',
    holidays: 'Holidays',
    icon: 'Icon',
    layout: 'Layout',
    skins: 'Skins',
    visualizer: 'Visualizer',
};

const Studio = () => {
    const [tab, setTab] = useState<null | string>('skins');
    const [q, setQ] = useState('');
    const words = q.trim().toLowerCase();
    const hits = words
        ? [...new Set(STUDIO_INDEX.filter(([k]) => k.includes(words)).map(([, t]) => t))]
        : [];
    return (
        <Stack gap="sm">
            <TextInput
                onChange={(e) => setQ(e.currentTarget.value)}
                placeholder="Search the Studio (e.g. cursor, dock, font)"
                size="xs"
                value={q}
            />
            {!!words && (
                <Group gap={4}>
                    {hits.length ? (
                        hits.map((t) => (
                            <Button
                                key={t}
                                onClick={() => {
                                    setTab(t);
                                    setQ('');
                                }}
                                size="compact-xs"
                                variant="light"
                            >
                                {STUDIO_TABS[t]}
                            </Button>
                        ))
                    ) : (
                        <Text isMuted size="xs">
                            Nothing called that - try another word
                        </Text>
                    )}
                </Group>
            )}
            <CitrusSwitch />
            <Tabs keepMounted={false} onChange={setTab} value={tab}>
                <Tabs.List>
                    <Tabs.Tab value="skins">Skins</Tabs.Tab>
                    <Tabs.Tab value="holidays">Holidays</Tabs.Tab>
                    <Tabs.Tab value="visualizer">Visualizer</Tabs.Tab>
                    <Tabs.Tab value="layout">Layout</Tabs.Tab>
                    <Tabs.Tab value="fonts">Fonts</Tabs.Tab>
                    <Tabs.Tab value="icon">Icon</Tabs.Tab>
                    <Tabs.Tab value="customize">Customize</Tabs.Tab>
                    <Tabs.Tab value="extras">Extras</Tabs.Tab>
                </Tabs.List>
                <Tabs.Panel pt="md" value="skins">
                    <Skins />
                </Tabs.Panel>
                <Tabs.Panel pt="md" value="holidays">
                    <Holidays />
                </Tabs.Panel>
                <Tabs.Panel pt="md" value="visualizer">
                    <Visualizers />
                </Tabs.Panel>
                <Tabs.Panel pt="md" value="layout">
                    <Layout />
                </Tabs.Panel>
                <Tabs.Panel pt="md" value="fonts">
                    <Fonts />
                </Tabs.Panel>
                <Tabs.Panel pt="md" value="icon">
                    <Icons />
                </Tabs.Panel>
                <Tabs.Panel pt="md" value="customize">
                    <Customize />
                </Tabs.Panel>
                <Tabs.Panel pt="md" value="extras">
                    <Extras />
                </Tabs.Panel>
            </Tabs>
        </Stack>
    );
};

// The Sour Studio: everything about how Sour Player looks, in one place.
export const openSourStudio = () =>
    openModal({ children: <Studio />, size: 'xl', title: 'Sour Studio' });

export const SourStudioButton = () => (
    <ActionIcon
        icon="palette"
        iconProps={{ size: 'lg' }}
        onClick={(e) => {
            e.stopPropagation();
            openSourStudio();
        }}
        size="sm"
        tooltip={{ label: 'Sour Studio: skins, holidays, visualizers (Ctrl+Alt+L)', openDelay: 0 }}
        variant="subtle"
    />
);
