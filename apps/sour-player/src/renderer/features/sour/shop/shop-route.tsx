import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useState } from 'react';

import styles from './shop-page.module.css';

import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { type SourProfile } from '/@/renderer/features/sour/api/sour-api';
import { openPeople, openProfileEditor } from '/@/renderer/features/sour/components/people';
import { SailIcon } from '/@/renderer/features/sour/shop/sail-icon';
import {
    shopPost,
    type StyleItem,
    UPDATE_HERMES,
    useStyleShop,
} from '/@/renderer/features/sour/shop/shop-api';
import {
    gameStyleOf,
    tryGameStyle,
    useGameStyleTry,
} from '/@/renderer/features/sour/skins/game-styles/game-styles';
import { StyleSwatch } from '/@/renderer/features/sour/skins/game-styles/style-swatch';
import {
    useMyProfile,
    useSourProfiles,
    useSourStore,
} from '/@/renderer/features/sour/store/sour.store';
import { Button } from '/@/shared/components/button/button';
import { Select } from '/@/shared/components/select/select';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

// The Shop (0.17): Game Styles, themes for the whole app, bought with points (a point for every song you
// listen to past halfway). Every look for your profile is free in Edit profile. No real money, no crates,
// no trading; gifts and wishlists are fine.

const PointsCard = ({ mine }: { mine: SourProfile }) => {
    const [log, setLog] = useState(false);
    return (
        <div className={styles.points}>
            <div className={styles.pointsTop}>
                <span className={styles.pointsIcon}>
                    <SailIcon icon="star" pixel="coins" size={22} />
                </span>
                <div className={styles.pointsText}>
                    <span className={styles.pointsNumber}>
                        {(mine.points ?? 0).toLocaleString()} points
                    </span>
                    <span className={styles.muted}>
                        {mine.pointsToday ?? 0} of {mine.pointsCap ?? 300} earned today
                    </span>
                </div>
            </div>
            <Text isMuted size="xs">
                A point for every song you listen to past halfway. Songs new to you and listening
                with friends give a bonus.
            </Text>
            <Button
                onClick={() => setLog((v) => !v)}
                radius="xl"
                size="compact-xs"
                variant="subtle"
                w="fit-content"
            >
                {log ? 'Hide your points lately' : 'Your points lately'}
            </Button>
            {log && (
                <ul className={styles.log}>
                    {(mine.pointsLog ?? []).slice(0, 10).map((l, i) => (
                        <li key={`${l.at}-${i}`}>
                            <b>{l.n > 0 ? `+${l.n}` : l.n}</b> {l.why}
                        </li>
                    ))}
                    {!mine.pointsLog?.length && <li>Nothing yet.</li>}
                </ul>
            )}
        </div>
    );
};

const GiftBox = ({
    friends,
    item,
    onSend,
}: {
    friends: SourProfile[];
    item: StyleItem;
    onSend: (to: string, note: string) => Promise<unknown>;
}) => {
    const [to, setTo] = useState<null | string>(null);
    const [note, setNote] = useState('');
    return (
        <div className={styles.gift}>
            <Select
                aria-label="Who gets it"
                data={friends.map((f) => ({
                    label: `${f.name}${f.shopWish?.includes(item.id) ? ' (wished for it)' : ''}`,
                    value: f.id,
                }))}
                onChange={setTo}
                placeholder="Gift it to..."
                size="xs"
                value={to}
            />
            <TextInput
                aria-label="A note"
                onChange={(e) => setNote(e.currentTarget.value)}
                placeholder="A note (if you like)"
                size="xs"
                value={note}
            />
            <Button
                disabled={!to}
                onClick={() => to && onSend(to, note)}
                radius="xl"
                size="xs"
                variant="filled"
            >
                Send it ({item.now} points)
            </Button>
        </div>
    );
};

const StyleCard = ({
    dropped,
    friends,
    item,
    mine,
    sale,
}: {
    dropped: boolean;
    friends: SourProfile[];
    item: StyleItem;
    mine: SourProfile;
    sale: boolean;
}) => {
    const url = useHermesUrl();
    const me = useSourStore((s) => s.me);
    const qc = useQueryClient();
    const trying = useGameStyleTry((s) => s.id);
    const [gift, setGift] = useState(false);
    const [busy, setBusy] = useState(false);
    const known = !!gameStyleOf(item.id);
    const have = (mine.ownedStyles ?? []).includes(item.id);
    const using = mine.style === item.id;
    const wished = (mine.shopWish ?? []).includes(item.id);
    const points = mine.points ?? 0;
    const act = (path: string, body: Record<string, unknown>, done?: string) => {
        if (!me) return Promise.resolve();
        setBusy(true);
        return shopPost(url, path, { ...body, key: me.key, profile: me.id })
            .then(() => {
                if (done) toast.success({ message: done });
                qc.invalidateQueries({ queryKey: ['sour-me'] });
                qc.invalidateQueries({ queryKey: ['sour-profiles', url] });
            })
            .catch((e: Error) => toast.error({ message: e.message }))
            .finally(() => setBusy(false));
    };
    return (
        <article className={clsx(styles.card, sale && styles.cardSale)}>
            <div className={styles.cardPreview}>
                <StyleSwatch id={item.id} />
            </div>
            <div className={styles.cardText}>
                <span className={styles.cardName}>{item.name}</span>
                {item.about && <span className={styles.muted}>{item.about}</span>}
                <span className={styles.price}>
                    {item.now < item.price && <s>{item.price}</s>} {item.now} points
                    {sale ? ' - on sale today' : dropped ? ' - price drop' : ''}
                </span>
            </div>
            <div className={styles.cardActions}>
                {have ? (
                    <Button
                        disabled={busy || (!known && !using)}
                        onClick={() =>
                            act(
                                'equip',
                                { item: using ? null : item.id, slot: 'style' },
                                using ? `Stopped using ${item.name}` : `Using ${item.name}`,
                            )
                        }
                        radius="xl"
                        size="xs"
                        variant={using ? 'default' : 'filled'}
                    >
                        {using ? 'Stop using' : 'Use'}
                    </Button>
                ) : (
                    <Button
                        disabled={busy || points < item.now}
                        onClick={() =>
                            act(
                                'buy',
                                { item: item.id },
                                `You got ${item.name}. Press Use to put it on.`,
                            )
                        }
                        radius="xl"
                        size="xs"
                        variant="filled"
                    >
                        Buy
                    </Button>
                )}
                <Button
                    disabled={!known}
                    onClick={() => {
                        tryGameStyle(trying === item.id ? null : item.id);
                        if (trying !== item.id)
                            toast.info({ message: `Trying ${item.name} for a minute` });
                    }}
                    radius="xl"
                    size="xs"
                    variant="subtle"
                >
                    {trying === item.id ? 'Stop trying' : 'Try it'}
                </Button>
                <Button
                    disabled={!friends.length}
                    onClick={() => setGift((g) => !g)}
                    radius="xl"
                    size="xs"
                    variant="subtle"
                >
                    Gift
                </Button>
                <Button
                    aria-pressed={wished}
                    onClick={() => act('wish', { item: item.id })}
                    radius="xl"
                    size="xs"
                    title="Your wishlist (friends can see it)"
                    variant="subtle"
                >
                    {wished ? 'On my wishlist' : 'Wishlist'}
                </Button>
            </div>
            {!known && (
                <Text isMuted size="xs">
                    Update Sour Player to use this one.
                </Text>
            )}
            {gift && (
                <GiftBox
                    friends={friends}
                    item={item}
                    onSend={(to, note) =>
                        act('buy', { item: item.id, note, to }, `Sent ${item.name}`).then(() =>
                            setGift(false),
                        )
                    }
                />
            )}
        </article>
    );
};

const ShopRoute = () => {
    const url = useHermesUrl();
    const me = useSourStore((s) => s.me);
    const mine = useMyProfile().data;
    const shop = useStyleShop();
    const friends = (useSourProfiles().data ?? []).filter((p) => p.id !== me?.id);
    // a newer Hermes Music says so on your profile; the list itself answers 404 on an older one
    const old = !!mine && !mine.shopVersion;
    const items = shop.data?.items ?? [];
    const featured = new Set(shop.data?.featured ?? []);
    const sorted = [...items].sort(
        (a, b) => Number(featured.has(b.id)) - Number(featured.has(a.id)),
    );

    return (
        <NativeScrollArea>
            <div className={styles.page}>
                <header className={styles.hero}>
                    <div className={styles.heroText}>
                        <h1 className={styles.title}>
                            <SailIcon icon="gift" pixel="shop" size={28} />
                            Shop
                        </h1>
                        <p className={styles.lead}>
                            Game Styles change how all of Sour Player looks. Buy them with points,
                            try them on first, or gift one to a friend.
                        </p>
                    </div>
                    {mine && <PointsCard mine={mine} />}
                </header>

                {!url && (
                    <Text className={styles.notice}>
                        Set your Hermes Music address first (Settings &gt; General).
                    </Text>
                )}
                {url && !me && (
                    <div className={styles.notice}>
                        <Text size="sm">
                            Make your profile first: points and styles go with it.
                        </Text>
                        <Button onClick={openPeople} radius="xl" size="xs" variant="filled">
                            Make my profile
                        </Button>
                    </div>
                )}
                {old || (mine && shop.isFetched && shop.data === null) ? (
                    <Text className={styles.notice}>{UPDATE_HERMES}</Text>
                ) : (
                    url &&
                    mine && (
                        <section className={styles.section}>
                            <h2 className={styles.sectionTitle}>Game Styles</h2>
                            {shop.isFetched && !items.length && (
                                <div className={styles.soon}>
                                    <SailIcon icon="sparkles" pixel="gamepad" size={40} />
                                    <span className={styles.soonTitle}>
                                        Game Styles are coming soon
                                    </span>
                                    <span className={styles.muted}>
                                        Keep listening: your points wait for you here.
                                    </span>
                                </div>
                            )}
                            {!!sorted.length && (
                                <div className={styles.grid}>
                                    {sorted.map((it) => (
                                        <StyleCard
                                            dropped={(shop.data?.dropped ?? []).includes(it.id)}
                                            friends={friends}
                                            item={it}
                                            key={it.id}
                                            mine={mine}
                                            sale={shop.data?.sale === it.id}
                                        />
                                    ))}
                                </div>
                            )}
                        </section>
                    )
                )}

                {mine && (
                    <section className={styles.free}>
                        <SailIcon icon="crown" pixel="achievement" size={28} />
                        <div className={styles.freeText}>
                            <span className={styles.sectionTitle}>Every look is free</span>
                            <span className={styles.muted}>
                                Decorations, frames, name styles, banners, entrances and chat
                                bubbles are in Edit profile, for everyone.
                                {mine.looksFree
                                    ? ' If you bought some before, their points came back to you.'
                                    : ''}
                            </span>
                        </div>
                        <Button
                            onClick={() => openProfileEditor(mine)}
                            radius="xl"
                            size="sm"
                            variant="default"
                        >
                            Edit profile
                        </Button>
                    </section>
                )}
            </div>
        </NativeScrollArea>
    );
};

export default ShopRoute;
