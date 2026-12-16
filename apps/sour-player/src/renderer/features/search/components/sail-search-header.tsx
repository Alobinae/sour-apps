import debounce from 'lodash/debounce';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate, useParams, useSearchParams } from 'react-router';

import {
    ALBUM_ARTIST_TABLE_COLUMNS,
    ALBUM_TABLE_COLUMNS,
    SONG_TABLE_COLUMNS,
} from '/@/renderer/components/item-list/item-table-list/default-columns';
import { SONG_DISPLAY_TYPES } from '/@/renderer/features/shared/components/list-config-menu';
import {
    SailListTitle,
    SailToolbar,
    SailViewOptions,
} from '/@/renderer/features/shared/sail/sail-list';
import styles from '/@/renderer/features/shared/sail/sail-list.module.css';
import { AppRoute } from '/@/renderer/router/routes';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

// the list each kind of result shows in (and whose view options the gear opens)
const LISTS = {
    [LibraryItem.ALBUM]: {
        listKey: ItemListKey.ALBUM,
        tableColumnsData: ALBUM_TABLE_COLUMNS,
    },
    // (the artist results are drawn with the Artists list's settings)
    [LibraryItem.ALBUM_ARTIST]: {
        listKey: ItemListKey.ARTIST,
        tableColumnsData: ALBUM_ARTIST_TABLE_COLUMNS,
    },
    [LibraryItem.SONG]: {
        displayTypes: SONG_DISPLAY_TYPES,
        listKey: ItemListKey.SONG,
        tableColumnsData: SONG_TABLE_COLUMNS,
    },
} as const;

export const searchListKey = (itemType: LibraryItem) =>
    itemType === LibraryItem.ALBUM
        ? ItemListKey.ALBUM
        : itemType === LibraryItem.ALBUM_ARTIST
          ? ItemListKey.ARTIST
          : ItemListKey.SONG;

// (0.17) The search results page in the Sail look on phones: a Sail title with Songs / Albums / Artists, the
// search box (what's typed changes the results as you go) and the view options. The same search as the older
// header (search-header.tsx); computers keep that one.
export const SailSearchHeader = ({ navigationId }: { navigationId: string }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { itemType } = useParams() as { itemType: LibraryItem };
    const [searchParams, setSearchParams] = useSearchParams();
    const [value, setValue] = useState(() => searchParams.get('query') || '');

    const send = useMemo(
        () =>
            debounce((query: string) => {
                setSearchParams({ query }, { replace: true, state: { navigationId } });
            }, 250),
        [navigationId, setSearchParams],
    );

    // (a search still waiting when the page closes isn't sent)
    useEffect(() => () => send.cancel(), [send]);

    const change = (next: string) => {
        setValue(next);
        send(next);
    };

    const tabs = [
        { label: t('entity.track', { count: 2 }), value: LibraryItem.SONG },
        { label: t('entity.album', { count: 2 }), value: LibraryItem.ALBUM },
        { label: t('entity.artist', { count: 2 }), value: LibraryItem.ALBUM_ARTIST },
    ];
    const list = LISTS[itemType as keyof typeof LISTS] ?? LISTS[LibraryItem.SONG];

    return (
        <>
            <SailListTitle
                onTab={(next) =>
                    navigate(
                        {
                            pathname: generatePath(AppRoute.SEARCH, { itemType: next }),
                            search: searchParams.toString(),
                        },
                        { replace: true, state: { navigationId } },
                    )
                }
                tab={itemType}
                tabs={tabs}
                title="Search"
            />
            <SailToolbar end={<SailViewOptions {...list} />}>
                <label className={`${styles.search} ${styles.searchWide}`}>
                    <Icon icon="search" size="sm" />
                    <input
                        aria-label="Search"
                        enterKeyHint="search"
                        onChange={(event) => change(event.currentTarget.value)}
                        placeholder="Songs, albums, artists"
                        spellCheck={false}
                        type="text"
                        value={value}
                    />
                    {value && (
                        <button
                            aria-label="Clear the search"
                            className={styles.clear}
                            onClick={() => change('')}
                            type="button"
                        >
                            <Icon icon="x" size={14} />
                        </button>
                    )}
                </label>
            </SailToolbar>
        </>
    );
};
