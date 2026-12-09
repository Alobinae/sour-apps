import { useIsSail } from '/@/renderer/features/home/sail/use-sail';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';

// (0.17) The album and playlist pages have Sail versions on computers. Phones and iPhones keep their own pages
// (the phone layout, or html.sour-ios on an iPad that is wide enough for the computer layout).
export const useSailDetail = () => {
    const sail = useIsSail();
    const phone = useIsMobile();
    const ios =
        typeof document !== 'undefined' && document.documentElement.classList.contains('sour-ios');
    return sail && !phone && !ios;
};
