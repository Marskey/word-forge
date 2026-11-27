#!/usr/bin/env python3
"""Add system search keys to an existing export, preserving edited entry XML."""
import argparse
import importlib.util
import json
import sqlite3
import tempfile
from datetime import datetime, timezone
from pathlib import Path

spec = importlib.util.spec_from_file_location('dictionary_export', Path(__file__).with_name('extract-macos-dictionaries.py'))
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)


def supplement(database, manifest_path):
    before = helpers.file_sha256(database)
    with tempfile.TemporaryDirectory(prefix='dictionary-index-', dir=database.parent) as directory:
        temporary = Path(directory) / database.name
        source = sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True)
        connection = sqlite3.connect(temporary)
        try:
            source.backup(connection)
            source.close()
            connection.execute('PRAGMA foreign_keys=ON')
            stored = connection.execute("SELECT value FROM export_metadata WHERE key='manifest'").fetchone()
            report = json.loads(manifest_path.read_text()) if manifest_path.exists() else json.loads(stored[0])
            with connection:
                for identifier, path in connection.execute('SELECT id,source_path FROM dictionaries').fetchall():
                    print(f'{identifier}: importing keyword index', flush=True)
                    result = helpers.import_search_index(connection, Path(path))
                    if not result:
                        raise ValueError(f'No system keyword index for {identifier}')
                    item = next(item for item in report['dictionaries'] if item['id'] == identifier)
                    item['searchIndex'] = result
                    item['aliasCount'] = connection.execute('SELECT count(*) FROM aliases a JOIN entries e ON e.id=a.entry_id WHERE e.dictionary_id=?', (identifier,)).fetchone()[0]
                report['schemaVersion'] = 2
                report['aliasCount'] = connection.execute('SELECT count(*) FROM aliases').fetchone()[0]
                report['searchIndexUpdatedAt'] = datetime.now(timezone.utc).isoformat()
                if 'system-search-index' not in report['content']:
                    report['content'].append('system-search-index')
                # Hash/size are calculated after closing the completed database.
                report.pop('databaseSha256', None)
                report.pop('databaseBytes', None)
                connection.execute("INSERT OR REPLACE INTO export_metadata VALUES ('manifest',?)", (json.dumps(report, ensure_ascii=False),))
            if connection.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or connection.execute('PRAGMA foreign_key_check').fetchone():
                raise ValueError('Supplemented dictionary failed integrity checks')
        finally:
            source.close()
            connection.close()
        if helpers.file_sha256(database) != before:
            raise ValueError('Database changed during supplementation; original left intact')
        report['databaseBytes'] = temporary.stat().st_size
        report['databaseSha256'] = helpers.file_sha256(temporary)
        # Stage each file on its destination filesystem before publishing.
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=manifest_path.parent, suffix='.json', delete=False) as stream:
            staged_manifest = Path(stream.name)
            try:
                stream.write(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
                stream.flush()
                temporary.replace(database)
                staged_manifest.replace(manifest_path)
            finally:
                staged_manifest.unlink(missing_ok=True)
        return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', type=Path, default=Path('.local-data/macos-dictionaries/oxford-chinese.sqlite3'))
    parser.add_argument('--manifest', type=Path)
    args = parser.parse_args()
    report = supplement(args.database, args.manifest or args.database.with_suffix('.manifest.json'))
    print(json.dumps({'aliasCount': report['aliasCount'], 'dictionaries': [
        {'id': item['id'], **item['searchIndex']} for item in report['dictionaries']
    ]}, ensure_ascii=False, indent=2))
