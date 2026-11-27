#!/usr/bin/env python3
"""Create small static lookup shards from oxford-chinese.sqlite3 (no network)."""
import argparse
import hashlib
import json
import re
import sqlite3
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path


def bucket(value):
    result = 2166136261
    for byte in value.encode('utf-8'):
        result = ((result ^ byte) * 16777619) & 0xffffffff
    return f'{result % 256:02x}'


def entry_blocks(xml):
    """Keep source text and sense/example boundaries, never executable markup."""
    fragments = []

    def visit(node):
        tag = node.tag.rsplit('}', 1)[-1]
        if tag in ('script', 'style', 'index'):
            return
        block = bool(set(node.get('class', '').split()) & {'hwg', 'gramb', 'semb', 'exg', 'subentry', 'idiom'}) or tag in ('p', 'div', 'br')
        if block:
            fragments.append('\n')
        fragments.append(node.text or '')
        for child in node:
            visit(child)
            fragments.append(child.tail or '')
        if block:
            fragments.append('\n')

    visit(ET.fromstring(xml))
    return [line for part in ''.join(fragments).split('\n') if (line := re.sub(r'\s+', ' ', part).strip())]


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')


def export(database, output):
    entries = {f'{i:02x}': {} for i in range(256)}
    aliases = {f'{i:02x}': {} for i in range(256)}
    with sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True) as connection:
        sources = [dict(zip(('id', 'name', 'copyright'), row)) for row in connection.execute('SELECT id,name,copyright FROM dictionaries ORDER BY id')]
        for identifier, headword, xml in connection.execute('SELECT id,headword,xml FROM entries ORDER BY ordinal,id'):
            key = str(identifier)
            entries[bucket(key)][key] = {'headword': headword, 'blocks': entry_blocks(xml)}
        for normalized, identifier in connection.execute('SELECT DISTINCT normalized,entry_id FROM aliases ORDER BY normalized,entry_id'):
            aliases[bucket(normalized)].setdefault(normalized, []).append(str(identifier))
    if not any(entries.values()) or not any(aliases.values()):
        raise ValueError('The source dictionary is empty')
    files = {f'{kind}/{key}.json': encode(value) for kind, shards in (('aliases', aliases), ('entries', entries)) for key, value in shards.items()}
    digest = hashlib.sha256()
    digest.update(encode(sources))
    for name, data in sorted(files.items()):
        digest.update(name.encode())
        digest.update(data)
    version = digest.hexdigest()[:20]
    # Publish the manifest last: a failed generation leaves the previous version usable.
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as staging:
        stage = Path(staging)
        for name, data in files.items():
            target = stage / version / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        destination = output / version
        if not destination.exists():
            (stage / version).rename(destination)
        manifest = {'format': 1, 'version': version, 'sources': sources, 'entryCount': sum(map(len, entries.values())),
                    'aliasCount': sum(map(len, aliases.values())), 'bytes': sum(map(len, files.values()))}
        temporary_manifest = stage / 'manifest.json'
        temporary_manifest.write_bytes(encode(manifest))
        temporary_manifest.replace(output / 'manifest.json')
    return manifest


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', type=Path, default=Path('.local-data/macos-dictionaries/oxford-chinese.sqlite3'))
    parser.add_argument('--output', type=Path, default=Path('public/data/oxford-chinese'))
    args = parser.parse_args()
    print(json.dumps(export(args.database, args.output), ensure_ascii=False, indent=2))
