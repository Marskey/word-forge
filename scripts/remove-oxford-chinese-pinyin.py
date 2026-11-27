#!/usr/bin/env python3
"""Remove explicitly marked Chinese pinyin, preserving all other XML bytes."""
import argparse
import hashlib
import importlib.util
import json
import sqlite3
from pathlib import Path
from xml.parsers import expat

spec = importlib.util.spec_from_file_location('dictionary_export', Path(__file__).with_name('extract-macos-dictionaries.py'))
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)


def remove_pinyin(xml):
    data = xml.encode('utf-8')
    parser = expat.ParserCreate()
    stack, ranges = [], []

    def start(name, attrs):
        offset = parser.CurrentByteIndex
        opening_end = data.index(b'>', offset) + 1
        stack.append((offset, opening_end, 'ty_pinyin' in attrs.get('class', '').split()))

    def end(name):
        offset, opening_end, marked = stack.pop()
        if marked and not any(item[2] for item in stack):
            finish = opening_end if data[offset:opening_end].rstrip().endswith(b'/>') else data.index(b'>', parser.CurrentByteIndex) + 1
            ranges.append((offset, finish))

    parser.StartElementHandler, parser.EndElementHandler = start, end
    parser.Parse(data, True)
    chunks, cursor = [], 0
    for start, end in sorted(ranges):
        chunks.append(data[cursor:start])
        cursor = end
    chunks.append(data[cursor:])
    return b''.join(chunks).decode('utf-8'), len(ranges)


def run(target):
    backup = target.with_name(target.stem + '.before-pinyin-removal.sqlite3')
    counts = {'updatedEntries': 0, 'removedPinyin': 0}
    with sqlite3.connect(target.resolve().as_uri() + '?mode=rw', uri=True) as connection:
        if connection.execute("SELECT 1 FROM export_metadata WHERE key='pinyin_removal'").fetchone():
            print('Pinyin removal already applied; nothing changed.')
            return
        if backup.exists():
            raise ValueError(f'Refusing to overwrite backup: {backup}')
        with sqlite3.connect(backup) as saved:
            connection.backup(saved)
        with connection:
            for identifier, xml in connection.execute("SELECT id,xml FROM entries WHERE xml LIKE '%ty_pinyin%'").fetchall():
                updated, removed = remove_pinyin(xml)
                if not removed:
                    continue
                parser = helpers.EntryParser()
                parser.feed(updated)
                connection.execute('UPDATE entries SET xml=?,plain_text=?,xml_sha256=? WHERE id=?',
                                   (updated, parser.plain_text, hashlib.sha256(updated.encode()).hexdigest(), identifier))
                counts['updatedEntries'] += 1
                counts['removedPinyin'] += removed
            if connection.execute("SELECT COUNT(*) FROM entries WHERE xml LIKE '%ty_pinyin%'").fetchone()[0]:
                raise ValueError('Some pinyin remains')
            if connection.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or connection.execute('PRAGMA foreign_key_check').fetchone():
                raise ValueError('Database integrity check failed')
            connection.execute('INSERT INTO export_metadata VALUES (?,?)', ('pinyin_removal', json.dumps({**counts, 'backup': str(backup)})))
    manifest_path = target.with_suffix('.manifest.json')
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text())
        manifest['databaseSha256'] = helpers.file_sha256(target)
        manifest['databaseBytes'] = target.stat().st_size
        manifest['pinyinRemoval'] = {**counts, 'backup': str(backup)}
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({**counts, 'backup': str(backup)}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', type=Path, default=Path('.local-data/macos-dictionaries/oxford-chinese.sqlite3'))
    run(parser.parse_args().database)
