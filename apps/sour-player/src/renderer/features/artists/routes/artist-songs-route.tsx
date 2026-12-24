import { useSailArtist } from '/@/renderer/features/artists/sail/sail-artist-bits';
import { SailArtistSubPage } from '/@/renderer/features/artists/sail/sail-artist-sub-page';
import SongListRoute from '/@/renderer/features/songs/routes/song-list-route';

// An artist's All songs is the Songs list filtered to them. (0.17) In the Sail look it gets the artist's
// back pill above the list (whose title is the artist's name), on computers and phones; the older looks show
// the list as before.
const ArtistSongsRoute = () => {
    const sail = useSailArtist();
    if (!sail) return <SongListRoute />;
    return (
        <SailArtistSubPage>
            <SongListRoute />
        </SailArtistSubPage>
    );
};

export default ArtistSongsRoute;
