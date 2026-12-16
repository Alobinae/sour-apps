import AlbumListRoute from '/@/renderer/features/albums/routes/album-list-route';
import { useSailArtist } from '/@/renderer/features/artists/sail/sail-artist-bits';
import { SailArtistSubPage } from '/@/renderer/features/artists/sail/sail-artist-sub-page';

// An artist's Discography is the Albums list filtered to them. (0.17) In the Sail look it gets the artist's
// back pill above the list (whose title is the artist's name), on computers and phones; the older looks show
// the list as before.
const ArtistDiscographyRoute = () => {
    const sail = useSailArtist();
    if (!sail) return <AlbumListRoute />;
    return (
        <SailArtistSubPage>
            <AlbumListRoute />
        </SailArtistSubPage>
    );
};

export default ArtistDiscographyRoute;
