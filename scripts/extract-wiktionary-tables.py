#!/usr/bin/env python3
"""Select Oxford entries from the English partitions of jake-anto/wiktionary.

Requires DuckDB only for this optional Parquet input path. The downstream
import-oxford-examples.py also accepts Kaikki JSONL directly without dependencies.
"""
import argparse
import hashlib
import json
import re
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ['entries', 'senses', 'examples', 'forms']:
        parser.add_argument(f'--{name}', required=True, type=Path)
    parser.add_argument('--pool', type=Path, default=ROOT / 'public/data/oxford-5000.json')
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--revision', required=True, help='Hugging Face immutable dataset revision')
    parser.add_argument('--dump-date', required=True, help='Snapshot date from the pinned dataset card')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-f0-9]{40}', args.revision):
        parser.error('--revision must be an immutable 40-character commit SHA')
    date.fromisoformat(args.dump_date)
    import duckdb
    connection = duckdb.connect()
    connection.execute('CREATE TABLE targets (lemma VARCHAR)')
    pool = json.loads(args.pool.read_text())
    connection.executemany('INSERT INTO targets VALUES (?)', [(word['lemma'],) for word in pool['words']])
    connection.execute('CREATE TABLE selected AS SELECT e.entry_id, e.word, e.pos FROM read_parquet(?) e JOIN targets t ON lower(e.word) = t.lemma WHERE e.lang_code = ?', [str(args.entries), 'en'])
    entries = {entry_id: {'word': word, 'pos': pos, 'lang_code': 'en', 'forms': [], 'senses': {}}
               for entry_id, word, pos in connection.execute('SELECT * FROM selected').fetchall()}
    for entry_id, sense_index, glosses, tags in connection.execute('SELECT s.entry_id, s.sense_idx, s.glosses, s.tags FROM read_parquet(?) s JOIN selected e USING (entry_id)', [str(args.senses)]).fetchall():
        entries[entry_id]['senses'][sense_index] = {'glosses': glosses or [], 'tags': tags or [], 'examples': []}
    for entry_id, sense_index, text, kind, ref in connection.execute('SELECT x.entry_id, x.sense_idx, x.text, x.type, x.ref FROM read_parquet(?) x JOIN selected e USING (entry_id) WHERE x.type = ? AND (x.ref IS NULL OR x.ref = ?)', [str(args.examples), 'example', '']).fetchall():
        sense = entries[entry_id]['senses'].get(sense_index)
        if sense:
            sense['examples'].append({'text': text or '', 'type': kind, 'ref': ref})
    for entry_id, form, tags in connection.execute('SELECT f.entry_id, f.form, f.tags FROM read_parquet(?) f JOIN selected e USING (entry_id)', [str(args.forms)]).fetchall():
        entries[entry_id]['forms'].append({'form': form, 'tags': tags or []})
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open('w', encoding='utf-8') as output:
        for entry_id in sorted(entries):
            entry = entries[entry_id]
            entry['senses'] = [sense for _, sense in sorted(entry['senses'].items())]
            output.write(json.dumps(entry, ensure_ascii=False) + '\n')
    files = []
    for name in ['entries', 'senses', 'examples', 'forms']:
        path = getattr(args, name)
        digest = hashlib.sha256()
        with path.open('rb') as stream:
            while chunk := stream.read(1024 * 1024):
                digest.update(chunk)
        files.append({'url': f'https://huggingface.co/datasets/jake-anto/wiktionary/resolve/{args.revision}/{name}/part=en/data_0.parquet', 'sha256': digest.hexdigest(), 'bytes': path.stat().st_size})
    manifest = {'url': f'https://huggingface.co/datasets/jake-anto/wiktionary/tree/{args.revision}',
                'sha256': hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest(),
                'dumpDate': args.dump_date, 'entryCount': connection.execute('SELECT count(*) FROM read_parquet(?)', [str(args.entries)]).fetchone()[0],
                'files': files, 'attribution': 'Wiktionary contributors; Jake Anto, Wiktionary Structured (2026), derived via Wiktextract; CC BY-SA 4.0'}
    args.output.with_suffix('.source.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    print(f'Selected {len(entries):,} Oxford entries; wrote {args.output}')


if __name__ == '__main__':
    main()
