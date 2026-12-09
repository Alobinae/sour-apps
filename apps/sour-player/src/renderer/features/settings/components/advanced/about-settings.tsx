import { memo } from 'react';

import packageJson from '../../../../../../package.json';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { APP_NAME } from '/@/shared/citrus';
import { Button } from '/@/shared/components/button/button';
import { Icon } from '/@/shared/components/icon/icon';
import { SOUR_REPO_SITE, SOUR_REPO_URL } from '/@/shared/sour-repo';

// who made it and where its source is (GPL-3.0: the app stays free software, Feishin's credit stays)
export const AboutSettings = memo(() => {
    const options: SettingOption[] = [
        {
            control: (
                <Button
                    component="a"
                    href={SOUR_REPO_URL}
                    rightSection={<Icon icon="externalLink" />}
                    target="_blank"
                    variant="default"
                >
                    Source code
                </Button>
            ),
            description: `Free software under GPL-3.0, based on Feishin by jeffvli and contributors. Source: ${SOUR_REPO_SITE}`,
            title: `${APP_NAME} ${packageJson.version}`,
        },
    ];

    return <SettingsSection options={options} title="About" />;
});
