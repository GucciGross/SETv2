"""Build two reproducible private-note imports using only synthetic content."""
import argparse
from base64 import b64decode
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.parse import quote
from zipfile import ZipFile, ZipInfo


INDEX = {'obsidian': 'Obsidian/Orchard plan', 'notion': 'Notion/Survey'}
TARGET = {'obsidian': 'Obsidian/Guides/Café harvest', 'notion': 'Notion/Visits/Pier'}
TABLE = 'Notion/Visits'
FRONT = '---\ntags: [field, orchard]\nsource: Synthetic field station\n---\n'
MISSING = 'missing-map.md'
UNSUPPORTED = 'timeline.html'
PNG = b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
CSV = ('\ufeffPlace,Count,Notes\r\n"River, north",2,"Cloudy\r\nwith rain"\r\n'
       'Pier,5,"Café [[literal text]]"\r\n').encode()


def _archive(entries):
    stream = BytesIO()
    with ZipFile(stream, 'w') as archive:
        for name, content in entries.items():
            # Fixed timestamp, platform and stored bytes keep retries byte-identical.
            info = ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
            info.create_system = 3
            archive.writestr(info, content)
    return stream.getvalue()


def fixtures(count=400):
    """Return one ZIP per source. The Notion CSV counts as one note."""
    if not 3 <= count <= 500:
        raise ValueError('Choose 3 to 500 notes per archive.')
    missing = f'\n\n[Map]({MISSING})'
    vault = {
        INDEX['obsidian'] + '.md': FRONT + '[[Guides/Café harvest|Open guide]]\n\n![[plot.png]]' + missing,
        TARGET['obsidian'] + '.md': 'Pick ripe fruit.\n\n[Back to plan](../Orchard%20plan.md)',
        'Obsidian/plot.png': PNG,
        UNSUPPORTED: '<p>Orchard timeline</p>',
    }
    folder = 'Notion ' + 'a' * 32
    plan = 'Survey ' + 'b' * 32 + '.md'
    visits = 'Visits ' + 'c' * 32
    guide = visits + '/Pier ' + 'd' * 32 + '.md'
    export = {
        f'{folder}/{plan}': FRONT + f'[Open guide]({quote(guide)})\n\n'
                            f'[Open visits]({quote(visits)}.csv)' + missing,
        f'{folder}/{guide}': f'Inspect the pier.\n\n[Back to plan](../{quote(plan)})',
        f'{folder}/{visits}.csv': CSV,
        UNSUPPORTED: '<p>Survey timeline</p>',
    }
    for i in range(count - 2):
        vault[f'Obsidian/Plots/Plot {i:03}.md'] = f'Orchard plot {i}. Check the trees.'
    for i in range(count - 3):
        export[f'{folder}/Samples/Sample {i:03} {i:032x}.md'] = f'Survey sample {i}. Record the water level.'
    return {'obsidian': _archive(vault), 'notion': _archive(export)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path, help='New directory outside this checkout')
    parser.add_argument('--count', type=int, default=400, help='Notes per archive (3–500)')
    args = parser.parse_args()
    directory = args.directory.resolve()
    if directory.is_relative_to(Path(__file__).resolve().parents[3]) or directory.exists():
        parser.error('Choose a new directory outside this checkout.')
    try:
        archives = fixtures(args.count)
    except ValueError as error:
        parser.error(str(error))
    directory.mkdir(mode=0o700)
    for source, data in archives.items():
        name = source + '.zip'
        with (directory / name).open('xb') as file:
            file.write(data)
        print(f'{name}  {args.count} notes  {len(data)} bytes  SHA-256 {sha256(data).hexdigest()}')


if __name__ == '__main__':
    main()
