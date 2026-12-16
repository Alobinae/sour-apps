"""Writes mobile/sidestore.json, the SideStore / AltStore source for Sour Player for iPhone.

Run after publishing an ios-v<version> release (sour-tools/ios-release.sh does it):
    python mobile/sidestore-source.py <version> <build> <path to the .ipa> "<what's new>"
        [--repo OWNER/REPO] [--source URL] [--out FILE]

    --repo    the repo the ios-v<version> release is on (default Alobinae/sour-apps): the new version's
              download link points there. Older versions keep their links (their files stay where they are).
    --source  the URL this copy of the source is read from (its "sourceURL", and the icons next to it).
              Without it the file keeps the one it has.
    --out     the file to update (default: sidestore.json next to this script)

With only --source (no version) the links of the file are brought up to date and nothing is added.

There are two copies (both with the same "identifier", so SideStore sees one source):
- the one people add from 0.17 on, in Alobinae/sour-apps on the "release" branch:
  https://raw.githubusercontent.com/Alobinae/sour-apps/release/apps/sour-player/mobile/sidestore.json
- the old one friends added before (keep it up to date; SideStore keeps reading it):
  https://raw.githubusercontent.com/Urmomnumber1/feishin/hermes-music-video/mobile/sidestore.json
SideStore offers every new version in either as an update.
"""
import argparse
import datetime
import json
import os

here = os.path.dirname(os.path.abspath(__file__))
SOUR_APPS = 'Alobinae/sour-apps'
NEW_SOURCE = f'https://raw.githubusercontent.com/{SOUR_APPS}/release/apps/sour-player/mobile/sidestore.json'

parser = argparse.ArgumentParser(description='Update the SideStore source for Sour Player for iPhone.')
parser.add_argument('release', nargs='*', metavar='VERSION BUILD IPA NOTES')
parser.add_argument('--repo', default=SOUR_APPS)
parser.add_argument('--source')
parser.add_argument('--out', default=os.path.join(here, 'sidestore.json'))
args = parser.parse_args()
if len(args.release) not in (0, 4) or (not args.release and not args.source):
    parser.error('give VERSION BUILD IPA NOTES, or --source alone')
out = args.out


def icon_next_to(source_url):
    # the source sits in <base>/mobile/sidestore.json, the icon in <base>/assets/icons/ios-1024.png
    base = source_url.rsplit('/mobile/', 1)[0]
    return f'{base}/assets/icons/ios-1024.png'


source_url = args.source or NEW_SOURCE
source = json.load(open(out, encoding='utf-8')) if os.path.exists(out) else {
    'name': 'Sour Player',
    'identifier': 'com.anjalo.sourplayer.source',
    'subtitle': 'The music player for Hermes Music',
    'sourceURL': source_url,
    'iconURL': icon_next_to(source_url),
    'tintColor': '#5058CC',
    'apps': [{
        'name': 'Sour Player',
        'bundleIdentifier': 'com.anjalo.sourplayer',
        'developerName': 'Anjalo',
        'subtitle': 'The music player for Hermes Music',
        'localizedDescription': 'Play your Navidrome / Hermes Music library on your iPhone: lock screen and '
                                'Control Center controls, AirPods buttons, background playback, offline '
                                'playlists, the Sour Stage, profiles, listen along and Group Play.',
        'iconURL': icon_next_to(source_url),
        'tintColor': '#5058CC',
        'category': 'entertainment',
        'appPermissions': {
            'entitlements': [],
            'privacy': {
                'NSLocalNetworkUsageDescription': 'Sour Player connects to your music server and Hermes Music on your home network.',
            },
        },
        'versions': [],
    }],
    'news': [],
}

if args.source:
    icon = icon_next_to(args.source)
    source['sourceURL'] = args.source
    source['iconURL'] = icon
    for each in source['apps']:
        each['iconURL'] = icon


# the old account name still redirects, but the files are under the new one (Urmomnumber1 became Alobinae)
def direct(url):
    return url.replace('https://github.com/Urmomnumber1/', 'https://github.com/Alobinae/')


for each in source['apps']:
    for v in each.get('versions', []):
        if 'downloadURL' in v:
            v['downloadURL'] = direct(v['downloadURL'])
    if 'downloadURL' in each:
        each['downloadURL'] = direct(each['downloadURL'])

if args.release:
    version, build, ipa, notes = args.release
    app = next(a for a in source['apps'] if a['bundleIdentifier'] == 'com.anjalo.sourplayer')
    app['versions'] = [v for v in app['versions'] if v['version'] != version]
    app['versions'].insert(0, {
        'version': version,
        'buildVersion': str(build),
        'date': datetime.date.today().isoformat(),
        'localizedDescription': notes,
        'downloadURL': f'https://github.com/{args.repo}/releases/download/ios-v{version}/Sour-Player-{version}.ipa',
        'size': os.path.getsize(ipa),
        'minOSVersion': '15.0',
    })

# Older SideStore / AltStore read only these app-level fields (the newest version); newer ones read the list above
for each in source['apps']:
    if each.get('versions'):
        top = each['versions'][0]
        each.update({
            'version': top['version'],
            'versionDate': top['date'],
            'versionDescription': top.get('localizedDescription', each.get('versionDescription', '')),
            'downloadURL': top.get('downloadURL', each.get('downloadURL', '')),
            'size': top.get('size', each.get('size', 0)),
        })
json.dump(source, open(out, 'w', encoding='utf-8', newline='\n'), indent=2, ensure_ascii=False)
print('wrote', out)
