#!/usr/bin/env python3
"""Export authorized macOS Dictionary packages to an indexed local SQLite file.

Reads the source packages without modifying them. Requires Python 3.9+ only.
Original entry XML is retained alongside normalized search keys and plain text.
"""
import argparse
import hashlib
import json
import os
import plistlib
import re
import sqlite3
import struct
import tempfile
import unicodedata
import zlib
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from macos_dictionary_index import body_block_offsets, keyword_records

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUTPUT = ROOT / '.local-data/macos-dictionaries/oxford.sqlite3'
TARGETS = ('com.apple.dictionary.NOAD', 'com.apple.dictionary.zh_CN-en.OCD')
ASSET_ROOTS = (
    Path('/System/Library/AssetsV2/com_apple_MobileAsset_DictionaryServices_dictionary3macOS'),
    Path('/System/Library/AssetsV2/com_apple_MobileAsset_DictionaryServices_dictionaryOSX'),
    Path('/Library/Dictionaries'), Path.home() / 'Library/Dictionaries',
)


def normalize_headword(value):
    return ' '.join(unicodedata.normalize('NFKC', value).casefold().replace('’', "'").replace('‘', "'").split())


def file_sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def read_exact(stream, count):
    data = stream.read(count)
    if len(data) != count:
        raise ValueError(f'Truncated dictionary data at byte {stream.tell()}')
    return data


def entry_records(path):
    """Validate the body header, every zlib frame, and every length-prefixed entry."""
    with path.open('rb') as stream:
        header = read_exact(stream, 0x60)
        payload_end = 0x40 + struct.unpack_from('<I', header, 0x40)[0]
        block_count = struct.unpack_from('<I', header, 0x54)[0]
        if not block_count or not 0x60 < payload_end <= path.stat().st_size:
            raise ValueError('Unsupported or corrupt Dictionary Body.data header')
        for block_number in range(block_count):
            block_size = struct.unpack('<I', read_exact(stream, 4))[0]
            if not 8 < block_size <= 64 * 1024 * 1024 or stream.tell() + block_size > payload_end:
                raise ValueError(f'Invalid compressed block {block_number}')
            block = read_exact(stream, block_size)
            encoded_size, decoded_size = struct.unpack_from('<II', block)
            if encoded_size != block_size - 4 or not 0 < decoded_size <= 64 * 1024 * 1024:
                raise ValueError(f'Invalid frame lengths in block {block_number}')
            inflater = zlib.decompressobj()
            data = inflater.decompress(block[8:], decoded_size + 1)
            if not inflater.eof or inflater.unused_data or inflater.unconsumed_tail or len(data) != decoded_size:
                raise ValueError(f'Invalid zlib frame in block {block_number}')
            offset = 0
            while offset < len(data):
                if offset + 4 > len(data):
                    raise ValueError(f'Truncated entry length in block {block_number}')
                size = struct.unpack_from('<I', data, offset)[0]
                start, end = offset + 4, offset + 4 + size
                if not size or end > len(data):
                    raise ValueError(f'Truncated entry in block {block_number}')
                entry = data[start:end]
                if not entry.startswith(b'<d:entry') or not entry.rstrip().endswith(b'</d:entry>'):
                    raise ValueError(f'Unexpected entry format in block {block_number}')
                yield block_number, start, entry.decode('utf-8', errors='strict')
                offset = end
        if stream.tell() != payload_end:
            raise ValueError('Dictionary payload length or block count does not match its header')


class EntryParser(HTMLParser):
    """Extract searchable fields without discarding or rewriting the original XML."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.identifier = ''
        self.title = ''
        self.language = ''
        self.aliases = []
        self.parts = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'd:entry':
            self.identifier = attrs.get('id', '')
            self.title = attrs.get('d:title', '')
            self.language = attrs.get('lang', '')
        if tag == 'd:index' and attrs.get('d:value'):
            self.aliases.append(attrs['d:value'])
        if tag in ('script', 'style'):
            self.skip += 1
        if tag in ('div', 'p', 'br', 'li', 'h1', 'h2', 'h3', 'h4', 'section'):
            self.parts.append('\n')

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag in ('script', 'style') and self.skip:
            self.skip -= 1
        if tag in ('div', 'p', 'li', 'h1', 'h2', 'h3', 'h4', 'section'):
            self.parts.append('\n')

    def handle_data(self, data):
        if not self.skip and data.strip():
            self.parts.append(data)

    @property
    def plain_text(self):
        lines = [' '.join(line.split()) for line in ' '.join(self.parts).split('\n')]
        return '\n'.join(line for line in lines if line)


def package_info(package):
    path = package / 'Contents/Info.plist'
    metadata = plistlib.loads(path.read_bytes())
    identifier = metadata.get('CFBundleIdentifier')
    if not identifier or not (package / 'Contents/Resources/Body.data').is_file():
        raise ValueError(f'Not a supported dictionary package: {package}')
    return metadata


def discover_packages():
    selected = {}
    # Prefer the installed dictionary3 format over a legacy package of the same name.
    for root in ASSET_ROOTS:
        if not root.is_dir():
            continue
        candidates = list(root.glob('*.asset/AssetData/*.dictionary')) + list(root.glob('*.dictionary'))
        for package in sorted(candidates):
            info = package / 'Contents/Info.plist'
            if not info.is_file():
                continue
            identifier = plistlib.loads(info.read_bytes()).get('CFBundleIdentifier')
            if identifier in TARGETS and identifier not in selected:
                selected[identifier] = package
    missing = set(TARGETS) - selected.keys()
    if missing:
        raise ValueError(f'Installed dictionaries not found: {", ".join(sorted(missing))}. Use --source to specify packages.')
    return [selected[identifier] for identifier in TARGETS]


def schema(connection):
    connection.executescript('''
        PRAGMA foreign_keys=ON;
        PRAGMA user_version=1;
        CREATE TABLE dictionaries (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, version TEXT NOT NULL,
            copyright TEXT NOT NULL, source_path TEXT NOT NULL,
            body_sha256 TEXT NOT NULL, metadata_json TEXT NOT NULL, info_plist BLOB NOT NULL
        );
        CREATE TABLE entries (
            id INTEGER PRIMARY KEY, dictionary_id TEXT NOT NULL REFERENCES dictionaries(id),
            source_entry_id TEXT NOT NULL, ordinal INTEGER NOT NULL, headword TEXT NOT NULL,
            normalized_headword TEXT NOT NULL, language TEXT NOT NULL,
            xml TEXT NOT NULL, plain_text TEXT NOT NULL, xml_sha256 TEXT NOT NULL,
            source_block INTEGER NOT NULL, source_block_offset INTEGER NOT NULL,
            UNIQUE(dictionary_id, ordinal)
        );
        CREATE TABLE aliases (
            normalized TEXT NOT NULL, entry_id INTEGER NOT NULL REFERENCES entries(id),
            value TEXT NOT NULL, kind TEXT NOT NULL,
            PRIMARY KEY(normalized, entry_id, value)
        ) WITHOUT ROWID;
        CREATE TABLE export_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    ''')


def import_search_index(connection, package):
    metadata = package_info(package)
    identifier = metadata['CFBundleIdentifier']
    index = next((item for item in metadata.get('IDXDictionaryIndexes', []) if item.get('IDXIndexName') == 'DCSKeywordIndex'), None)
    if index is None:
        return None
    if index.get('TrieAuxiliaryDataOptions', {}).get('IDXIndexPath') != 'KeyText.data':
        raise ValueError('Unsupported keyword data path')
    resources = package / 'Contents/Resources'
    body = resources / 'Body.data'
    saved = connection.execute('SELECT body_sha256 FROM dictionaries WHERE id=?', (identifier,)).fetchone()
    if not saved or file_sha256(body) != saved[0]:
        raise ValueError('System dictionary body does not match the exported database')
    paths = [package / 'Contents/Info.plist', resources / 'KeyText.data', resources / 'KeyText.index']
    digests = {str(path.relative_to(package)): file_sha256(path) for path in paths}
    offsets = body_block_offsets(body)
    entries = {(offsets[block], offset - 4): entry_id for entry_id, block, offset in connection.execute(
        'SELECT id,source_block,source_block_offset FROM entries WHERE dictionary_id=?', (identifier,))}
    connection.execute('''CREATE TABLE IF NOT EXISTS search_index (
        dictionary_id TEXT NOT NULL REFERENCES dictionaries(id), ordinal INTEGER NOT NULL,
        entry_id INTEGER NOT NULL REFERENCES entries(id), normalized TEXT NOT NULL,
        keyword TEXT NOT NULL, headword TEXT NOT NULL, title TEXT NOT NULL, anchor TEXT NOT NULL,
        yomi TEXT NOT NULL, sort_key TEXT NOT NULL, flags INTEGER NOT NULL,
        PRIMARY KEY(dictionary_id, ordinal)
    ) WITHOUT ROWID''')
    connection.execute('DELETE FROM search_index WHERE dictionary_id=?', (identifier,))
    count, anchors = 0, 0
    before = connection.execute('SELECT count(*) FROM aliases').fetchone()[0]
    rows, aliases = [], []

    def flush():
        connection.executemany('INSERT INTO search_index VALUES (?,?,?,?,?,?,?,?,?,?,?)', rows)
        connection.executemany('INSERT OR IGNORE INTO aliases VALUES (?,?,?,?)', aliases)
        rows.clear()
        aliases.clear()

    for count, record in enumerate(keyword_records(resources / 'KeyText.data', index), 1):
        entry_id = entries.get((record['body_block'], record['body_offset']))
        if entry_id is None:
            raise ValueError(f'Keyword {record["DCSKeyword"]!r} references an unknown body ID')
        keyword = record['DCSKeyword']
        normalized = normalize_headword(keyword)
        if not normalized:
            raise ValueError('Empty normalized system keyword')
        rows.append((identifier, count, entry_id, normalized, keyword, record['DCSHeadword'],
                     record['DCSEntryTitle'], record['DCSAnchor'], record['DCSYomiWord'],
                     record.get('DCSSortKey', ''), record['flags']))
        aliases.append((normalized, entry_id, keyword, 'system-index'))
        anchors += bool(record['DCSAnchor'])
        if len(rows) == 1000:
            flush()
    flush()
    if not count:
        raise ValueError('System keyword index is empty')
    if file_sha256(body) != saved[0] or any(file_sha256(path) != digests[str(path.relative_to(package))] for path in paths):
        raise ValueError('System dictionary changed during index import')
    connection.execute('PRAGMA user_version=2')
    return {'recordCount': count, 'anchoredRecordCount': anchors,
            'addedAliasCount': connection.execute('SELECT count(*) FROM aliases').fetchone()[0] - before,
            'sourceSha256': digests}


def export_package(connection, package):
    metadata = package_info(package)
    identifier = metadata['CFBundleIdentifier']
    body = package / 'Contents/Resources/Body.data'
    files = []
    for relative in ('Contents/Info.plist', 'Contents/Resources/Body.data', 'Contents/Resources/KeyText.data', 'Contents/Resources/KeyText.index', 'Contents/Resources/EntryID.data', 'Contents/Resources/EntryID.index'):
        path = package / relative
        if path.is_file():
            files.append({'path': relative, 'bytes': path.stat().st_size, 'sha256': file_sha256(path)})
    digest = next(item['sha256'] for item in files if item['path'].endswith('/Body.data'))
    name = metadata.get('CFBundleDisplayName', metadata.get('CFBundleName', package.stem))
    version = metadata.get('CFBundleShortVersionString', metadata.get('CFBundleVersion', ''))
    connection.execute('INSERT INTO dictionaries VALUES (?,?,?,?,?,?,?,?)', (
        identifier, name, str(version), metadata.get('DCSDictionaryCopyright', ''), str(package), digest,
        json.dumps(metadata, ensure_ascii=False, default=str), (package / 'Contents/Info.plist').read_bytes(),
    ))
    count, aliases = 0, 0
    for count, (block, offset, xml) in enumerate(entry_records(body), 1):
        entry = EntryParser()
        entry.feed(xml)
        entry.close()
        if not entry.identifier:
            raise ValueError(f'Entry {count} in {name} has no source ID')
        headword = entry.title or next(iter(entry.aliases), '') or entry.identifier
        cursor = connection.execute('INSERT INTO entries (dictionary_id,source_entry_id,ordinal,headword,normalized_headword,language,xml,plain_text,xml_sha256,source_block,source_block_offset) VALUES (?,?,?,?,?,?,?,?,?,?,?)', (
            identifier, entry.identifier, count, headword, normalize_headword(headword), entry.language,
            xml, entry.plain_text, hashlib.sha256(xml.encode('utf-8')).hexdigest(), block, offset,
        ))
        seen = set()
        for value, kind in [(headword, 'headword'), *[(value, 'entry-index') for value in entry.aliases]]:
            normalized = normalize_headword(value)
            if (normalized, value) in seen:
                continue
            seen.add((normalized, value))
            connection.execute('INSERT INTO aliases VALUES (?,?,?,?)', (normalized, cursor.lastrowid, value, kind))
            aliases += 1
        if count % 25000 == 0:
            print(f'{name}: {count:,} entries extracted', flush=True)
    if not count:
        raise ValueError(f'No entries found in {name}')
    # Reading must not silently accept a source changed by a system update mid-export.
    if file_sha256(body) != digest:
        raise ValueError(f'Dictionary source changed during export: {name}')
    search_index = import_search_index(connection, package)
    if search_index:
        aliases += search_index['addedAliasCount']
    return {'id': identifier, 'name': name, 'version': str(version), 'sourcePath': str(package),
            'copyright': metadata.get('DCSDictionaryCopyright', ''), 'entryCount': count,
            'aliasCount': aliases, 'files': files, **({'searchIndex': search_index} if search_index else {})}


def export(packages, output, manifest_path):
    output.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary_name = tempfile.mkstemp(prefix=output.name + '.', suffix='.tmp', dir=output.parent)
    os.close(descriptor)
    temporary = Path(temporary_name)
    connection = None
    try:
        connection = sqlite3.connect(temporary)
        schema(connection)
        report = {'version': 1, 'exportedAt': datetime.now(timezone.utc).isoformat(),
                  'format': 'sqlite3', 'schemaVersion': 1, 'database': output.name,
                  'content': ['original-entry-xml', 'normalized-plain-text', 'headword-index', 'source-metadata'],
                  'resourcesIncluded': False, 'dictionaries': []}
        with connection:
            for package in packages:
                result = export_package(connection, package)
                report['dictionaries'].append(result)
                print(f"{result['name']}: saved {result['entryCount']:,} entries", flush=True)
            connection.executescript('''
                CREATE INDEX entries_headword_idx ON entries(normalized_headword, dictionary_id);
                CREATE INDEX entries_source_id_idx ON entries(dictionary_id, source_entry_id);
            ''')
            report['entryCount'] = sum(item['entryCount'] for item in report['dictionaries'])
            report['aliasCount'] = sum(item['aliasCount'] for item in report['dictionaries'])
            if any(item.get('searchIndex') for item in report['dictionaries']):
                report['schemaVersion'] = 2
                report['content'].append('system-search-index')
            connection.execute('INSERT INTO export_metadata VALUES (?,?)', ('manifest', json.dumps(report, ensure_ascii=False)))
        integrity = connection.execute('PRAGMA integrity_check').fetchone()[0]
        if integrity != 'ok' or connection.execute('PRAGMA foreign_key_check').fetchone():
            raise ValueError(f'Exported database failed integrity checks: {integrity}')
        connection.close()
        connection = None
        report['databaseBytes'] = temporary.stat().st_size
        report['databaseSha256'] = file_sha256(temporary)
        manifest_temp = manifest_path.with_suffix('.json.tmp')
        manifest_temp.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        temporary.replace(output)
        manifest_temp.replace(manifest_path)
        return report
    finally:
        if connection:
            connection.close()
        if temporary.exists():
            temporary.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', action='append', type=Path, help='Authorized .dictionary package; repeat for each source')
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument('--manifest', type=Path)
    args = parser.parse_args()
    packages = args.source or discover_packages()
    report = export(packages, args.output, args.manifest or args.output.with_suffix('.manifest.json'))
    print(f"Export complete: {report['entryCount']:,} entries, {report['databaseBytes']:,} bytes")
    print(args.output)


if __name__ == '__main__':
    main()
