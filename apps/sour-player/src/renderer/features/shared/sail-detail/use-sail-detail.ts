import { useIsSailDesktop } from '/@/renderer/features/shared/sail/use-sail-desktop';

// (0.17) The album and playlist pages have Sail versions on computers. Phones and iPhones keep their own pages.
// (useIsSailDesktop is right on the first render, so a phone never paints the computer page first.)
export const useSailDetail = useIsSailDesktop;
