#!/usr/bin/env python3
"""Remove BrE pronunciations, retain AmE IPA, and add matched NOAD respellings."""
import argparse
from collections import Counter, defaultdict
from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import re
import shutil
from pathlib import Path
import sqlite3
import tempfile
import xml.etree.ElementTree as ET
from xml.parsers import expat

BASE = Path('.local-data/macos-dictionaries')
NS = 'http://www.apple.com/DTDs/DictionaryService-1.0.rng'
ET.register_namespace('d', NS)
spec = importlib.util.spec_from_file_location('dictionary_export', Path(__file__).with_name('extract-macos-dictionaries.py'))
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)


def read_only(path):
    return sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)


def classes(node):
    return node.get('class', '').split()


def source_groups(db):
    groups = defaultdict(dict)
    for entry_id, headword, xml in db.execute('SELECT id,headword,xml FROM entries ORDER BY id'):
        for node in ET.fromstring(xml).iter():
            if 'prx' not in classes(node) or node.get('dialect') != 'AmE':
                continue
            key = node.get('prlexid')
            respellings = tuple(''.join(n.itertext()).strip() for n in node.iter() if 't_respell' in classes(n))
            if not key or not respellings:
                continue
            replacement = ET.Element('span', {
                'class': 'noad-pronunciation',
                'data-pronunciation-source': 'com.apple.dictionary.NOAD',
                'data-pronunciation-system': 'NOAD-respelling',
                'data-source-entry-id': str(entry_id),
            })
            replacement.text = 'NOAD | '
            for child in node.iter():
                if 't_respell' in classes(child):
                    phonetic = deepcopy(child)
                    phonetic.tail = ' / '
                    replacement.append(phonetic)
            replacement[-1].tail = ' | '
            replacement.tail = 'IPA '
            groups[key].setdefault(respellings, {
                'xml': ET.tostring(replacement, encoding='unicode'),
                'entry_id': entry_id, 'headword': headword, 'respellings': respellings,
            })
    return groups


def pronunciation_ranges(xml):
    """Find exact byte ranges; leave every byte outside matched groups untouched."""
    data = xml.encode('utf-8')
    parser = expat.ParserCreate()
    stack, ranges = [], []

    def start(name, attrs):
        offset = parser.CurrentByteIndex
        opening_end = data.index(b'>', offset) + 1
        stack.append((attrs, offset, opening_end))

    def end(name):
        attrs, offset, opening_end = stack.pop()
        if 'prx' not in attrs.get('class', '').split() or attrs.get('dialect') not in ('AmE', 'BrE'):
            return
        finish = opening_end if data[offset:opening_end].rstrip().endswith(b'/>') else data.index(b'>', parser.CurrentByteIndex) + 1
        ranges.append((offset, finish, attrs))

    parser.StartElementHandler, parser.EndElementHandler = start, end
    parser.Parse(data, True)
    return data, sorted(ranges)


def transform(xml, groups):
    data, ranges = pronunciation_ranges(xml)
    chunks, changes, skipped, cursor = [], [], [], 0
    for start, end, attrs in ranges:
        if attrs.get('dialect') == 'BrE':
            chunks.extend((data[cursor:start], b''))
            cursor = end
            changes.append({'action': 'removed_BrE', 'prlexid': attrs.get('prlexid')})
            continue
        key = attrs.get('prlexid')
        choices = groups.get(key, {})
        if len(choices) != 1:
            skipped.append({'prlexid': key, 'reason': 'ambiguous' if choices else 'no_source'})
            continue
        source = next(iter(choices.values()))
        old_group = data[start:end]
        phonetic = re.search(rb'<span\b(?=[^>]*\bclass="[^"]*\bph\b)[^>]*>', old_group)
        if phonetic is None:
            raise ValueError(f'AmE group without IPA: {key}')
        insertion = phonetic.start()
        replacement = old_group[:insertion] + source['xml'].encode('utf-8') + old_group[insertion:]
        chunks.extend((data[cursor:start], replacement))
        cursor = end
        changes.append({'action': 'added_NOAD', 'prlexid': key, 'source_entry_id': source['entry_id'],
                        'source_headword': source['headword'], 'respellings': source['respellings']})
    chunks.append(data[cursor:])
    updated = b''.join(chunks).decode('utf-8')
    if changes:
        ET.fromstring(updated)
    return updated, changes, skipped


def run(source, target, backup):
    if len({source.resolve(), target.resolve(), backup.resolve()}) != 3:
        raise ValueError('Source, target, and backup paths must be different')
    if backup.exists():
        raise ValueError(f'Backup already exists; refusing to overwrite: {backup}')
    source_hash = helpers.file_sha256(source)
    target_hash = helpers.file_sha256(target)
    with read_only(source) as source_db, read_only(target) as original:
        if original.execute("SELECT 1 FROM export_metadata WHERE key='noad_pronunciation_override'").fetchone():
            raise ValueError('NOAD pronunciation override already applied')
        groups = source_groups(source_db)
        if not groups:
            raise ValueError('No NOAD respellings found')
        # The SQLite backup API rewrites header counters. Use a byte-for-byte
        # backup for this extracted, rollback-journal database, checked by hash.
        if original.execute('PRAGMA journal_mode').fetchone()[0] != 'delete':
            raise ValueError('Byte-exact backup requires a rollback-journal database')
        with target.open('rb') as current, backup.open('xb') as saved:
            shutil.copyfileobj(current, saved)
        if helpers.file_sha256(backup) != target_hash:
            raise ValueError('Backup differs from the original database')
        handle = tempfile.NamedTemporaryFile(prefix=target.name + '.', suffix='.tmp', dir=target.parent, delete=False)
        temporary = Path(handle.name)
        handle.close()
        report = {'source': str(source), 'source_sha256': source_hash, 'target': str(target),
                  'original_sha256': target_hash, 'backup': str(backup),
                  'system': 'NOAD-respelling plus original IPA', 'dialect': 'AmE',
                  'created_at': datetime.now(timezone.utc).isoformat(), 'entries': [], 'skipped': []}
        counts = Counter()
        try:
            with sqlite3.connect(temporary) as output:
                original.backup(output)
                with output:
                    for entry_id, headword, xml in original.execute('SELECT id,headword,xml FROM entries ORDER BY id'):
                        updated, changes, skipped = transform(xml, groups)
                        counts['scanned_entries'] += 1
                        counts['added_noad_groups'] += sum(c['action'] == 'added_NOAD' for c in changes)
                        counts['removed_bre_groups'] += sum(c['action'] == 'removed_BrE' for c in changes)
                        counts['unmatched_groups'] += len(skipped)
                        report['skipped'].extend({'entry_id': entry_id, 'headword': headword, **s} for s in skipped)
                        if not changes:
                            continue
                        counts['updated_entries'] += 1
                        parser = helpers.EntryParser()
                        parser.feed(updated)
                        output.execute('UPDATE entries SET xml=?,plain_text=?,xml_sha256=? WHERE id=?',
                                       (updated, parser.plain_text, hashlib.sha256(updated.encode()).hexdigest(), entry_id))
                        report['entries'].append({'entry_id': entry_id, 'headword': headword, 'changes': changes})
                    report['counts'] = dict(counts)
                    output.execute('INSERT INTO export_metadata VALUES (?,?)',
                                   ('noad_pronunciation_override', json.dumps({k: v for k, v in report.items() if k not in ('entries', 'skipped')}, ensure_ascii=False)))
                verify(original, output, groups)
            if helpers.file_sha256(source) != source_hash or helpers.file_sha256(target) != target_hash:
                raise ValueError('A database changed during replacement')
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)
    report['output_sha256'] = helpers.file_sha256(target)
    report_path = target.with_suffix('.noad-pronunciation.json')
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    manifest_path = target.with_suffix('.manifest.json')
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text())
        manifest.setdefault('originalExportDatabaseSha256', manifest.get('databaseSha256'))
        manifest['databaseSha256'] = report['output_sha256']
        manifest['pronunciationOverride'] = {**report['counts'], 'source': str(source), 'backup': str(backup), 'report': str(report_path)}
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'counts': dict(counts), 'backup': str(backup), 'report': str(report_path)}, ensure_ascii=False))


def verify(original, output, groups):
    if output.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or output.execute('PRAGMA foreign_key_check').fetchone():
        raise ValueError('Database integrity check failed')
    # Exhaustively compare all tables, including untouched fields and text outside
    # pronunciation groups. This protects Chinese meanings, examples and aliases.
    for name, in original.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"):
        quoted = '"' + name.replace('"', '""') + '"'
        old_rows = original.execute(f'SELECT * FROM {quoted} ORDER BY rowid' if name != 'aliases' else 'SELECT * FROM aliases ORDER BY normalized,entry_id,value')
        new_rows = output.execute(f'SELECT * FROM {quoted} ORDER BY rowid' if name != 'aliases' else 'SELECT * FROM aliases ORDER BY normalized,entry_id,value')
        columns = [c[0] for c in old_rows.description]
        for old in old_rows:
            new = new_rows.fetchone()
            if new is None:
                raise ValueError(f'Missing row in {name}')
            expected = list(old)
            if name == 'entries':
                index = columns.index('xml')
                updated, changes, _ = transform(old[index], groups)
                if changes:
                    parser = helpers.EntryParser()
                    parser.feed(updated)
                    expected[index] = updated
                    expected[columns.index('plain_text')] = parser.plain_text
                    expected[columns.index('xml_sha256')] = hashlib.sha256(updated.encode()).hexdigest()
            if tuple(expected) != new:
                raise ValueError(f'Unexpected data change in {name}')
        remaining = new_rows.fetchall()
        if name == 'export_metadata':
            if len(remaining) != 1 or remaining[0][0] != 'noad_pronunciation_override':
                raise ValueError('Unexpected metadata changes')
        elif remaining:
            raise ValueError(f'Unexpected rows in {name}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=BASE / 'new-oxford-american.sqlite3')
    parser.add_argument('--target', type=Path, default=BASE / 'oxford-chinese.sqlite3')
    parser.add_argument('--backup', type=Path, default=BASE / 'oxford-chinese.before-noad-pronunciation.sqlite3')
    args = parser.parse_args()
    run(args.source, args.target, args.backup)


if __name__ == '__main__':
    main()
