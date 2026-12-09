import { useIsSail } from '/@/renderer/features/home/sail/use-sail';

// (0.17) The album and playlist pages have Sail versions, on computers and (since the phone step) on phones too:
// phones get the same page with its phone pieces (useIsSailPhone). The older looks keep their own pages.
export const useSailDetail = useIsSail;
