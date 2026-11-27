#!/usr/bin/env python3
"""Look up a headword in the extracted macOS dictionaries without network access."""
import argparse
import importlib.util
import json
import sqlite3
from pathlib import Path

spec = importlib.util.spec_from_file_location('macos_dictionary_export', Path(__file__).with_name('extract-macos-dictionaries.py'))
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('word')
    parser.add_argument('--database', type=Path, default=helpers.DEFAULT_OUTPUT)
    parser.add_argument('--dictionary', help='Source ID, such as com.apple.dictionary.NOAD')
    parser.add_argument('--limit', type=int, default=10)
    parser.add_argument('--xml', action='store_true', help='Include the original XML in JSON output')
    args = parser.parse_args()
    if not 1 <= args.limit <= 100:
        parser.error('--limit must be between 1 and 100')
    connection = sqlite3.connect(args.database.resolve().as_uri() + '?mode=ro', uri=True)
    connection.row_factory = sqlite3.Row
    fields = 'e.source_entry_id,e.headword,e.dictionary_id,d.name AS dictionary,d.copyright,e.plain_text'
    if args.xml:
        fields += ',e.xml'
    query = f'SELECT {fields} FROM aliases a JOIN entries e ON e.id=a.entry_id JOIN dictionaries d ON d.id=e.dictionary_id WHERE a.normalized=?'
    parameters = [helpers.normalize_headword(args.word)]
    if args.dictionary:
        query += ' AND e.dictionary_id=?'
        parameters.append(args.dictionary)
    query += ' GROUP BY e.id ORDER BY d.id,e.ordinal LIMIT ?'
    rows = connection.execute(query, [*parameters, args.limit]).fetchall()
    connection.close()
    print(json.dumps([dict(row) for row in rows], ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
