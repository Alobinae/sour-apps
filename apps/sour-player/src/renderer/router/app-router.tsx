import { lazy, Suspense } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router';

import { ShuffleAllContextModal } from '/@/renderer/features/player/components/shuffle-all-modal';
import { RouterErrorBoundary } from '/@/renderer/features/shared/components/router-error-boundary';
import { AuthenticationOutlet } from '/@/renderer/layouts/authentication-outlet';
import { ResponsiveLayout } from '/@/renderer/layouts/responsive-layout';
import { AppOutlet } from '/@/renderer/router/app-outlet';
import { AppRoute } from '/@/renderer/router/routes';
import { TitlebarOutlet } from '/@/renderer/router/titlebar-outlet';
import { BaseContextModal, ModalsProvider } from '/@/shared/components/modal/modal';
import { Spinner } from '/@/shared/components/spinner/spinner';

const NowPlayingRoute = lazy(
    () => import('/@/renderer/features/now-playing/routes/now-playing-route'),
);

const AlbumListRoute = lazy(() => import('/@/renderer/features/albums/routes/album-list-route'));

const SongListRoute = lazy(() => import('/@/renderer/features/songs/routes/song-list-route'));

const PlaylistDetailSongListRoute = lazy(
    () => import('/@/renderer/features/playlists/routes/playlist-detail-song-list-route'),
);

const PlaylistListRoute = lazy(
    () => import('/@/renderer/features/playlists/routes/playlist-list-route'),
);

const ActionRequiredRoute = lazy(
    () => import('/@/renderer/features/action-required/routes/action-required-route'),
);

const InvalidRoute = lazy(
    () => import('/@/renderer/features/action-required/routes/invalid-route'),
);

const LoginRoute = lazy(() => import('/@/renderer/features/login/routes/login-route'));

const NoNetworkRoute = lazy(
    () => import('/@/renderer/features/action-required/routes/no-network-route'),
);

const HomeRoute = lazy(() => import('/@/renderer/features/home/routes/home-route'));

const ArtistListRoute = lazy(() => import('/@/renderer/features/artists/routes/artist-list-route'));

const AlbumArtistListRoute = lazy(
    () => import('/@/renderer/features/artists/routes/album-artist-list-route'),
);

const AlbumArtistDetailRoute = lazy(
    () => import('/@/renderer/features/artists/routes/album-artist-detail-route'),
);

const AlbumArtistDetailTopSongsListRoute = lazy(
    () => import('../features/artists/routes/album-artist-detail-top-songs-list-route'),
);

const AlbumArtistDetailFavoriteSongsListRoute = lazy(
    () => import('../features/artists/routes/album-artist-detail-favorite-songs-list-route'),
);

// (0.17) an artist's Discography and All songs: the Albums and Songs lists, with a Sail title on top
const ArtistDiscographyRoute = lazy(
    () => import('/@/renderer/features/artists/routes/artist-discography-route'),
);

const ArtistSongsRoute = lazy(
    () => import('/@/renderer/features/artists/routes/artist-songs-route'),
);

const AlbumDetailRoute = lazy(
    () => import('/@/renderer/features/albums/routes/album-detail-route'),
);

const DummyAlbumDetailRoute = lazy(
    () => import('/@/renderer/features/albums/routes/dummy-album-detail-route'),
);

const InstrumentalsRoute = lazy(
    () => import('/@/renderer/features/sour/library/instrumentals-route'),
);

const VersionsRoute = lazy(() => import('/@/renderer/features/sour/library/versions-route'));
const SortVersionsRoute = lazy(
    () => import('/@/renderer/features/sour/library/sort-versions-route'),
);

const RadioListRoute = lazy(() => import('/@/renderer/features/radio/routes/radio-list-route'));

const SearchRoute = lazy(() => import('/@/renderer/features/search/routes/search-route'));

const FavoritesRoute = lazy(() => import('/@/renderer/features/favorites/routes/favorites-route'));

const SettingsRoute = lazy(() => import('/@/renderer/features/settings/routes/settings-route'));

// 0.17: the Shop (Game Styles) is a page of its own
const SourShopRoute = lazy(() => import('/@/renderer/features/sour/shop/shop-route'));

const SourHubRoute = lazy(() => import('/@/renderer/features/sour/routes/sour-hub-route'));

const SourLibraryRoute = lazy(() => import('/@/renderer/features/sour/routes/sour-library-route'));

// 0.17: the Discord Bot page is Sour Box; Request music is a page
const SourBoxRoute = lazy(() => import('/@/renderer/features/sour/sour-box/box-route'));

const RequestRoute = lazy(
    () => import('/@/renderer/features/hermes-request/components/request-route'),
);

const PodcastsRoute = lazy(() => import('/@/renderer/features/sour/podcasts/podcasts-route'));

// phones: the Library, Search and You tabs
const PhoneLibraryRoute = lazy(() =>
    import('/@/renderer/features/sour/mobile/phone-tabs').then((m) => ({
        default: m.PhoneLibraryTab,
    })),
);
const PhoneOfflineRoute = lazy(() =>
    import('/@/renderer/features/sour/mobile/phone-tabs').then((m) => ({
        default: m.PhoneOffline,
    })),
);
const PhonePeopleRoute = lazy(() =>
    import('/@/renderer/features/sour/mobile/phone-tabs').then((m) => ({ default: m.PhonePeople })),
);
const PhoneTVRoute = lazy(() =>
    import('/@/renderer/features/sour/mobile/phone-tabs').then((m) => ({ default: m.PhoneTV })),
);
const PhoneSearchRoute = lazy(() =>
    import('/@/renderer/features/sour/mobile/phone-pages').then((m) => ({
        default: m.PhoneSearch,
    })),
);
const PhoneMeRoute = lazy(() =>
    import('/@/renderer/features/sour/mobile/phone-pages').then((m) => ({ default: m.PhoneMe })),
);

const LazySettingsContextModal = lazy(() =>
    import('/@/renderer/features/settings/components/settings-modal').then((module) => ({
        default: module.SettingsContextModal,
    })),
);

const SettingsContextModal = (props: any) => (
    <Suspense fallback={<Spinner container />}>
        <LazySettingsContextModal {...props} />
    </Suspense>
);

const LazyLyricsSettingsContextModal = lazy(() =>
    import('/@/renderer/features/lyrics/components/lyrics-settings-modal').then((module) => ({
        default: module.LyricsSettingsContextModal,
    })),
);

const LyricsSettingsContextModal = (props: any) => (
    <Suspense fallback={<Spinner container />}>
        <LazyLyricsSettingsContextModal {...props} />
    </Suspense>
);

const LazyListConfigSettingsContextModal = lazy(() =>
    import('/@/renderer/features/shared/components/list-config-settings-modal').then((module) => ({
        default: module.ListConfigSettingsContextModal,
    })),
);

const ListConfigSettingsContextModal = (props: any) => (
    <Suspense fallback={<Spinner container />}>
        <LazyListConfigSettingsContextModal {...props} />
    </Suspense>
);

const LazyAddToPlaylistContextModal = lazy(() =>
    import('/@/renderer/features/playlists/components/add-to-playlist-context-modal').then(
        (module) => ({
            default: module.AddToPlaylistContextModal,
        }),
    ),
);

const AddToPlaylistContextModal = (props: any) => (
    <Suspense fallback={<Spinner container />}>
        <LazyAddToPlaylistContextModal {...props} />
    </Suspense>
);

const LazySaveAndReplaceContextModal = lazy(() =>
    import('/@/renderer/features/playlists/components/save-and-replace-context-modal').then(
        (module) => ({
            default: module.SaveAndReplaceContextModal,
        }),
    ),
);

const SaveAndReplaceContextModal = (props: any) => (
    <Suspense fallback={<Spinner container />}>
        <LazySaveAndReplaceContextModal {...props} />
    </Suspense>
);

const LazyUpdatePlaylistContextModal = lazy(() =>
    import('/@/renderer/features/playlists/components/update-playlist-form').then((module) => ({
        default: module.UpdatePlaylistContextModal,
    })),
);

const UpdatePlaylistContextModal = (props: any) => (
    <Suspense fallback={<Spinner container />}>
        <LazyUpdatePlaylistContextModal {...props} />
    </Suspense>
);

const LazyShareItemContextModal = lazy(() =>
    import('/@/renderer/features/sharing/components/share-item-context-modal').then((module) => ({
        default: module.ShareItemContextModal,
    })),
);

const ShareItemContextModal = (props: any) => (
    <Suspense fallback={<Spinner container />}>
        <LazyShareItemContextModal {...props} />
    </Suspense>
);

const LazyVisualizerSettingsContextModal = lazy(() =>
    import('/@/renderer/features/visualizer/components/audiomotionanalyzer/visualizer-settings-modal').then(
        (module) => ({
            default: module.VisualizerSettingsContextModal,
        }),
    ),
);

const VisualizerSettingsContextModal = (props: any) => (
    <Suspense fallback={<Spinner container />}>
        <LazyVisualizerSettingsContextModal {...props} />
    </Suspense>
);

const LazySongEditContextModal = lazy(() =>
    import('/@/renderer/features/tag-editor/components/song-edit-context-modal').then((module) => ({
        default: module.SongEditContextModal,
    })),
);

const SongEditContextModal = (props: any) => (
    <Suspense fallback={<Spinner container />}>
        <LazySongEditContextModal {...props} />
    </Suspense>
);

const LazyFullScreenPlayerSettingsContextModal = lazy(() =>
    import('/@/renderer/features/player/components/full-screen-player-settings-modal').then(
        (module) => ({
            default: module.FullScreenPlayerSettingsContextModal,
        }),
    ),
);

const FullScreenPlayerSettingsContextModal = (props: any) => (
    <Suspense fallback={<Spinner container />}>
        <LazyFullScreenPlayerSettingsContextModal {...props} />
    </Suspense>
);

const appRouterModals = {
    addToPlaylist: AddToPlaylistContextModal,
    base: BaseContextModal,
    editMetadata: SongEditContextModal,
    fullScreenPlayerSettings: FullScreenPlayerSettingsContextModal,
    listConfigSettings: ListConfigSettingsContextModal,
    lyricsSettings: LyricsSettingsContextModal,
    saveAndReplace: SaveAndReplaceContextModal,
    settings: SettingsContextModal,
    shareItem: ShareItemContextModal,
    shuffleAll: ShuffleAllContextModal,
    updatePlaylist: UpdatePlaylistContextModal,
    visualizerSettings: VisualizerSettingsContextModal,
};

export const AppRouter = () => {
    const router = (
        <HashRouter useTransitions={false}>
            <ModalsProvider modals={appRouterModals}>
                <RouterErrorBoundary>
                    <Routes>
                        <Route element={<AuthenticationOutlet />}>
                            <Route element={<TitlebarOutlet />}>
                                <Route element={<AppOutlet />}>
                                    <Route element={<ResponsiveLayout />}>
                                        <Route element={<HomeRoute />} index />
                                        <Route element={<HomeRoute />} path={AppRoute.HOME} />
                                        <Route element={<SearchRoute />} path={AppRoute.SEARCH} />
                                        <Route
                                            element={<FavoritesRoute />}
                                            path={AppRoute.FAVORITES}
                                        />
                                        <Route
                                            element={<SettingsRoute />}
                                            path={AppRoute.SETTINGS}
                                        />
                                        <Route
                                            element={<SourShopRoute />}
                                            path={AppRoute.SOUR_SHOP}
                                        />
                                        <Route
                                            element={<SourHubRoute />}
                                            path={AppRoute.SOUR_HUB}
                                        />
                                        <Route
                                            element={<SourLibraryRoute />}
                                            path={AppRoute.SOUR_LIBRARY}
                                        />
                                        <Route
                                            element={<SourBoxRoute />}
                                            path={AppRoute.SOUR_BOX}
                                        />
                                        <Route
                                            element={<Navigate replace to={AppRoute.SOUR_BOX} />}
                                            path={AppRoute.SOUR_DISCORD_BOT}
                                        />
                                        <Route element={<RequestRoute />} path={AppRoute.REQUEST} />
                                        <Route
                                            element={<PodcastsRoute />}
                                            path={AppRoute.SOUR_PODCASTS}
                                        />
                                        <Route
                                            element={<PhoneLibraryRoute />}
                                            path={AppRoute.PHONE_LIBRARY}
                                        />
                                        <Route
                                            element={<PhoneSearchRoute />}
                                            path={AppRoute.PHONE_SEARCH}
                                        />
                                        <Route
                                            element={<PhoneMeRoute />}
                                            path={AppRoute.PHONE_ME}
                                        />
                                        <Route
                                            element={<PhoneOfflineRoute />}
                                            path={AppRoute.PHONE_OFFLINE}
                                        />
                                        <Route
                                            element={<PhoneTVRoute />}
                                            path={AppRoute.PHONE_TV}
                                        />
                                        <Route
                                            element={<PhonePeopleRoute />}
                                            path={AppRoute.SOUR_PEOPLE}
                                        />
                                        <Route
                                            element={<NowPlayingRoute />}
                                            path={AppRoute.NOW_PLAYING}
                                        />
                                        {/* 0.17: the Genres pages are gone; old links go Home */}
                                        <Route
                                            element={<Navigate replace to={AppRoute.HOME} />}
                                            path="/library/genres/*"
                                        />
                                        <Route
                                            element={<AlbumListRoute />}
                                            path={AppRoute.LIBRARY_ALBUMS}
                                        />
                                        <Route
                                            element={<AlbumDetailRoute />}
                                            path={AppRoute.LIBRARY_ALBUMS_DETAIL}
                                        />
                                        <Route
                                            element={<ArtistListRoute />}
                                            path={AppRoute.LIBRARY_ARTISTS}
                                        />
                                        <Route path={AppRoute.LIBRARY_ARTISTS_DETAIL}>
                                            <Route element={<AlbumArtistDetailRoute />} index />
                                            <Route
                                                element={<ArtistDiscographyRoute />}
                                                path={AppRoute.LIBRARY_ARTISTS_DETAIL_DISCOGRAPHY}
                                            />
                                            <Route
                                                element={<ArtistSongsRoute />}
                                                path={AppRoute.LIBRARY_ARTISTS_DETAIL_SONGS}
                                            />
                                            <Route
                                                element={<AlbumArtistDetailTopSongsListRoute />}
                                                path={AppRoute.LIBRARY_ARTISTS_DETAIL_TOP_SONGS}
                                            />
                                            <Route
                                                element={
                                                    <AlbumArtistDetailFavoriteSongsListRoute />
                                                }
                                                path={
                                                    AppRoute.LIBRARY_ARTISTS_DETAIL_FAVORITE_SONGS
                                                }
                                            />
                                        </Route>
                                        <Route
                                            element={<DummyAlbumDetailRoute />}
                                            path={AppRoute.FAKE_LIBRARY_ALBUM_DETAILS}
                                        />
                                        <Route
                                            element={<SongListRoute />}
                                            path={AppRoute.LIBRARY_SONGS}
                                        />
                                        <Route
                                            element={<InstrumentalsRoute />}
                                            path={AppRoute.LIBRARY_INSTRUMENTALS}
                                        />
                                        <Route
                                            element={<VersionsRoute />}
                                            path={AppRoute.LIBRARY_VERSIONS}
                                        />
                                        <Route
                                            element={<SortVersionsRoute />}
                                            path={AppRoute.LIBRARY_SORT_VERSIONS}
                                        />
                                        {/* 0.17: the Folders page is gone; old links go Home */}
                                        <Route
                                            element={<Navigate replace to={AppRoute.HOME} />}
                                            path="/library/folders/*"
                                        />
                                        <Route
                                            element={<PlaylistListRoute />}
                                            path={AppRoute.PLAYLISTS}
                                        />
                                        <Route element={<RadioListRoute />} path={AppRoute.RADIO} />
                                        <Route
                                            element={<PlaylistDetailSongListRoute />}
                                            path={AppRoute.PLAYLISTS_DETAIL_SONGS}
                                        />
                                        <Route path={AppRoute.LIBRARY_ALBUM_ARTISTS}>
                                            <Route element={<AlbumArtistListRoute />} index />
                                            <Route path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL}>
                                                <Route element={<AlbumArtistDetailRoute />} index />
                                                <Route
                                                    element={<ArtistDiscographyRoute />}
                                                    path={
                                                        AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_DISCOGRAPHY
                                                    }
                                                />
                                                <Route
                                                    element={<ArtistSongsRoute />}
                                                    path={
                                                        AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_SONGS
                                                    }
                                                />
                                                <Route
                                                    element={<AlbumArtistDetailTopSongsListRoute />}
                                                    path={
                                                        AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_TOP_SONGS
                                                    }
                                                />
                                                <Route
                                                    element={
                                                        <AlbumArtistDetailFavoriteSongsListRoute />
                                                    }
                                                    path={
                                                        AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_FAVORITE_SONGS
                                                    }
                                                />
                                            </Route>
                                        </Route>
                                        <Route element={<InvalidRoute />} path="*" />
                                    </Route>
                                </Route>
                            </Route>
                        </Route>
                        <Route element={<TitlebarOutlet />}>
                            <Route element={<ResponsiveLayout shell />}>
                                <Route
                                    element={<ActionRequiredRoute />}
                                    path={AppRoute.ACTION_REQUIRED}
                                />
                                <Route element={<LoginRoute />} path={AppRoute.LOGIN} />
                            </Route>
                            <Route element={<ResponsiveLayout />}>
                                <Route element={<NoNetworkRoute />} path={AppRoute.NO_NETWORK} />
                            </Route>
                        </Route>
                    </Routes>
                </RouterErrorBoundary>
            </ModalsProvider>
        </HashRouter>
    );

    return router;
};
