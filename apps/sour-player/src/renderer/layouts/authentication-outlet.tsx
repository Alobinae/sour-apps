import { Outlet, useLocation } from 'react-router';

import {
    useServerAuthenticated,
    worksWithoutServer,
} from '/@/renderer/hooks/use-server-authenticated';
import { Center } from '/@/shared/components/center/center';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { AuthState } from '/@/shared/types/types';

export const AuthenticationOutlet = () => {
    const authState = useServerAuthenticated();
    const { pathname } = useLocation();

    // (0.17) Downloads doesn't wait for the music server: the saved songs play without it
    if (authState === AuthState.LOADING && !worksWithoutServer(pathname)) {
        return (
            <Center h="100vh" w="100%">
                <Spinner container />
            </Center>
        );
    }

    return <Outlet />;
};
