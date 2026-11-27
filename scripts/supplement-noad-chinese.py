#!/usr/bin/env python3
"""Copy the complete NOAD database and add resumable Chinese translations.

Translations are authored in conversation, exported to JSON, then imported here.
No network requests or translation services are used.
"""
import argparse
from contextlib import contextmanager
import hashlib
import json
import re
import shlex
import sqlite3
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

DEFAULT_SOURCE = Path('.local-data/macos-dictionaries/new-oxford-american.sqlite3')
DEFAULT_OUTPUT = DEFAULT_SOURCE.with_name('new-oxford-american.zh.sqlite3')

SENSES_SCHEMA = '''CREATE TABLE senses (
    entry_id INTEGER NOT NULL, source_entry_id TEXT NOT NULL,
    headword TEXT NOT NULL, normalized_headword TEXT NOT NULL,
    sense_key TEXT PRIMARY KEY, sense_id TEXT NOT NULL, sense_index INTEGER NOT NULL,
    part_of_speech TEXT NOT NULL, phrase TEXT NOT NULL,
    definition_en TEXT NOT NULL, context_en TEXT NOT NULL,
    definition_zh TEXT, context_zh TEXT, translator TEXT,
    CHECK (definition_zh IS NULL OR length(trim(definition_zh)) > 0),
    CHECK (context_zh IS NULL OR length(trim(context_zh)) > 0)
)'''


def migrate_chinese(db):
    """Merge old definition/gloss pairs; example translations remain pending."""
    columns = [row[1] for row in db.execute('PRAGMA table_info(senses)')]
    if 'definition_zh' in columns:
        return
    with db:
        db.execute('BEGIN IMMEDIATE')
        db.execute(SENSES_SCHEMA.replace('CREATE TABLE senses', 'CREATE TABLE senses_v3', 1))
        db.execute('''INSERT INTO senses_v3 SELECT
            entry_id,source_entry_id,headword,normalized_headword,sense_key,sense_id,
            sense_index,part_of_speech,phrase,definition_en,context_en,
            CASE WHEN translation_zh IS NULL THEN NULL ELSE translation_zh || '；' || gloss_zh END,
            NULL,translator FROM senses''')
        if db.execute('SELECT count(*) FROM senses').fetchone()[0] != db.execute('SELECT count(*) FROM senses_v3').fetchone()[0]:
            raise ValueError('Sense count changed during migration')
        db.execute('DROP TABLE senses')
        db.execute('ALTER TABLE senses_v3 RENAME TO senses')
        db.execute('CREATE INDEX senses_headword ON senses(normalized_headword)')
        db.execute('CREATE INDEX senses_entry ON senses(entry_id,sense_index)')
        db.execute("UPDATE metadata SET value='3' WHERE key='schema_version'")


def text(node):
    return ' '.join(''.join(node.itertext()).split())


def classes(node):
    return node.get('class', '').split()


def extract_senses(xml):
    root = ET.fromstring(xml)
    parents = {child: parent for parent in root.iter() for child in parent}
    for index, node in enumerate(n for n in root.iter() if 'df' in classes(n)):
        ancestors = []
        parent = parents.get(node)
        while parent is not None:
            ancestors.append(parent)
            parent = parents.get(parent)
        owner = next((n for n in ancestors if n.get('id')), root)
        phrase = next((n for n in ancestors if 'subEntry' in classes(n)), None)
        group = next((n for n in ancestors if 'se1' in classes(n)), None)
        # Phrase definitions must not inherit a different main-entry POS.
        scope = phrase if phrase is not None else group
        pos = next((text(n) for n in scope.iter() if 'pos' in classes(n)), '') if scope is not None else ''
        label = next((text(n) for n in phrase.iter() if 'l' in classes(n)), '') if phrase is not None else ''
        yield {
            'sense_key': f'{owner.get("id", root.get("id"))}/df/{index + 1}',
            'sense_id': owner.get('id', ''), 'sense_index': index + 1,
            'part_of_speech': pos, 'phrase': label, 'definition_en': text(node),
            'context_en': text(owner),
        }


def extract_sense_examples(xml):
    """Keep examples with their nearest owning sense, excluding neighboring senses."""
    root = ET.fromstring(xml)
    parents = {child: parent for parent in root.iter() for child in parent}
    owners = []
    for node in (n for n in root.iter() if 'df' in classes(n)):
        owner = parents.get(node, root)
        while not owner.get('id') and owner in parents:
            owner = parents[owner]
        owners.append(owner)
    grouped = {owner: [] for owner in owners}
    for example in (n for n in root.iter() if 'ex' in classes(n)):
        ancestor = parents.get(example)
        while ancestor is not None and ancestor not in grouped:
            if 'ex' in classes(ancestor):
                break
            ancestor = parents.get(ancestor)
        if ancestor in grouped and text(example):
            grouped[ancestor].append(text(example))
    return {f'{owner.get("id", root.get("id"))}/df/{i}': grouped[owner]
            for i, owner in enumerate(owners, 1)}


def export_pending(db, limit, words=(), missing_context=False):
    condition = ("s.definition_zh IS NOT NULL AND (s.context_zh IS NULL OR trim(s.context_zh)='')"
                 if missing_context else 's.definition_zh IS NULL')
    params = []
    if words:
        condition += ' AND s.normalized_headword IN (' + ','.join('?' for _ in words) + ')'
        params.extend(words)
    query = f'''SELECT s.*,e.xml AS source_xml FROM senses s JOIN entries e ON e.id=s.entry_id
        WHERE {condition} ORDER BY s.entry_id,s.sense_index'''
    rows = []
    last_entry, examples = None, {}
    for result in db.execute(query, params):
        row = dict(result)
        xml = row.pop('source_xml')
        if row['entry_id'] != last_entry:
            examples = extract_sense_examples(xml)
            last_entry = row['entry_id']
        row['examples_en'] = examples[row['sense_key']]
        if missing_context and not row['examples_en']:
            continue
        rows.append(row)
        if len(rows) == limit:
            break
    return rows


def write_ai_prompt(batch, database, missing_context, limit=100, words=()):
    prompt = batch.with_suffix('.prompt.md')
    command = f'python3 scripts/supplement-noad-chinese.py import --output {shlex.quote(str(database))} --batch {shlex.quote(str(batch))}'
    export_command = (f'python3 scripts/supplement-noad-chinese.py export --output {shlex.quote(str(database))}'
                      f' --limit {limit} --batch {shlex.quote(str(batch))}')
    if missing_context:
        export_command += ' --missing-context'
    for word in words:
        export_command += ' --word ' + shlex.quote(word)
    mode = ('从头补译已有中文释义、但缺少中文例句的义项。保留 definition_zh 的现有内容。'
            if missing_context else '逐义补充中文释义和例句译文。')
    prompt.write_text(f'''读取 `{batch}`，{mode}

- 由你直接翻译，不调用翻译 API。
- 保留所有英文、ID、词性、短语及 examples_en，不改动已有译文。
- definition_zh 使用“完整中文释义；简明中文释义”，以中文分号分隔。
- context_zh 只翻译 examples_en 中的例句，按原顺序用 ` | ` 分隔，不放释义。
- 有例句的记录必须补全 context_zh；examples_en 为空时才保留 null。
- 本批不足以确认含义时，可读取同一数据库对应 entries.xml 的上下文。
- 保存 JSON 后执行以下命令写入完整副本：

```sh
{command}
```

完成后执行以下命令获取下一批，继续翻译和导入。脚本每次从头扫描，已补完的记录会自动跳过：

```sh
{export_command}
```

JSON 数组为空表示当前导出范围已处理完毕。导入前不得覆盖未完成的批次文件。
''')
    return prompt


def digest(path):
    checksum = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            checksum.update(block)
    return checksum.hexdigest()


def connect(path):
    connection = sqlite3.connect(path.resolve().as_uri() + '?mode=rw', uri=True)
    connection.row_factory = sqlite3.Row
    return connection


@contextmanager
def original_copy(source, output):
    """Build beside the destination; publish only after all checks succeed."""
    if source.resolve() == output.resolve():
        raise ValueError('Output must be separate from the original dictionary')
    handle = tempfile.NamedTemporaryFile(prefix=output.name + '.', suffix='.tmp',
                                         dir=output.parent, delete=False)
    temporary = Path(handle.name)
    handle.close()
    original = sqlite3.connect(source.resolve().as_uri() + '?mode=ro', uri=True)
    db = sqlite3.connect(temporary)
    try:
        original.backup(db)
        yield original, db
        db.commit()
        verify_original_tables(original, db)
        if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            raise ValueError('Bilingual database integrity check failed')
        db.close()
        original.close()
        temporary.replace(output)
    finally:
        db.close()
        original.close()
        temporary.unlink(missing_ok=True)


def verify_original_tables(original, db):
    """Compare every original schema object and every value, including XML/BLOBs."""
    objects = original.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").fetchall()
    for kind, name, sql in objects:
        actual = db.execute('SELECT type,name,sql FROM sqlite_master WHERE name=?', (name,)).fetchone()
        if actual is None or tuple(actual) != (kind, name, sql):
            raise ValueError(f'Original schema mismatch: {name}')
        if kind != 'table':
            continue
        quoted = '"' + name.replace('"', '""') + '"'
        columns = original.execute(f'PRAGMA table_info({quoted})').fetchall()
        primary = sorted((column[5], column[1]) for column in columns if column[5])
        order = ','.join('"' + key.replace('"', '""') + '"' for _, key in primary) or 'rowid'
        query = f'SELECT * FROM {quoted} ORDER BY {order}'
        expected_rows, actual_rows = original.execute(query), db.execute(query)
        while True:
            expected, actual = expected_rows.fetchmany(128), actual_rows.fetchmany(128)
            if expected != [tuple(row) for row in actual]:
                raise ValueError(f'Original table data mismatch: {name}')
            if not expected:
                break


def prepare(source, output):
    if source.resolve() == output.resolve():
        raise ValueError('Output must be separate from the original dictionary')
    if output.exists():
        raise ValueError('Supplement already exists; use export/import/status to resume')
    source_hash = digest(source)
    with original_copy(source, output) as (original, db):
        db.executescript('''
            CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        ''')
        db.execute(SENSES_SCHEMA)
        db.execute('CREATE INDEX senses_headword ON senses(normalized_headword)')
        db.execute('CREATE INDEX senses_entry ON senses(entry_id,sense_index)')
        db.executemany('INSERT INTO metadata VALUES (?,?)', [
            ('schema_version', '3'), ('source_sha256', source_hash),
            ('source_file', source.name), ('translation_method', 'assistant-direct-no-api'),
        ])
        for entry_id, entry_source_id, headword, normalized, xml in original.execute(
                'SELECT id,source_entry_id,headword,normalized_headword,xml FROM entries ORDER BY id'):
            for sense in extract_senses(xml):
                db.execute('''INSERT INTO senses (
                    entry_id,source_entry_id,headword,normalized_headword,sense_key,sense_id,
                    sense_index,part_of_speech,phrase,definition_en,context_en)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?)''',
                    (entry_id, entry_source_id, headword, normalized, *sense.values()))
        if digest(source) != source_hash:
            raise ValueError('Original dictionary changed while preparing bilingual copy')


def consolidate(source, output):
    """Convert an existing sidecar into a complete copy, preserving all its data."""
    if source.resolve() == output.resolve():
        raise ValueError('Output must be separate from the original dictionary')
    previous = sqlite3.connect(output.resolve().as_uri() + '?mode=ro', uri=True)
    try:
        expected = previous.execute("SELECT value FROM metadata WHERE key='source_sha256'").fetchone()[0]
        if digest(source) != expected:
            raise ValueError('Original dictionary SHA-256 changed')
        with original_copy(source, output) as (_, db):
            for name in ('metadata', 'senses'):
                db.execute(previous.execute(
                    "SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone()[0])
                rows = previous.execute(f'SELECT * FROM "{name}"')
                placeholders = ','.join('?' for _ in rows.description)
                db.executemany(f'INSERT INTO "{name}" VALUES ({placeholders})', rows)
                # Check every supplement value before replacing the old file.
                expected_rows = previous.execute(f'SELECT * FROM "{name}" ORDER BY rowid')
                actual_rows = db.execute(f'SELECT * FROM "{name}" ORDER BY rowid')
                while True:
                    old, new = expected_rows.fetchmany(128), actual_rows.fetchmany(128)
                    if old != new:
                        raise ValueError(f'Chinese supplement data mismatch: {name}')
                    if not old:
                        break
            for sql, in previous.execute("SELECT sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL"):
                db.execute(sql)
            migrate_chinese(db)
            db.execute("UPDATE metadata SET value='3' WHERE key='schema_version'")
            if digest(source) != expected:
                raise ValueError('Original dictionary changed while consolidating')
    finally:
        previous.close()


def import_batch(db, path):
    rows = json.loads(path.read_text())
    if not isinstance(rows, list) or not rows:
        raise ValueError('Expected a nonempty JSON array')
    seen = set()
    with db:
        for row in rows:
            row = dict(row)
            if isinstance(row.get('definition_zh'), str):
                row['definition_zh'] = row['definition_zh'].replace(';', '；')
            key = row['sense_key']
            if key in seen:
                raise ValueError(f'Duplicate sense: {key}')
            seen.add(key)
            existing = db.execute('SELECT * FROM senses WHERE sense_key=?', (key,)).fetchone()
            if existing is None or row['definition_en'] != existing['definition_en']:
                raise ValueError(f'Source mismatch: {key}')
            if row['context_zh'] is not None and row['context_en'] != existing['context_en']:
                raise ValueError(f'Example context mismatch: {key}')
            for field in ('definition_zh', 'context_zh'):
                value = row[field]
                if field == 'context_zh' and value is None:
                    continue
                if not isinstance(value, str) or not re.search('[\u3400-\u9fff]', value):
                    raise ValueError(f'Missing Chinese in {field}: {key}')
            for field in ('definition_zh', 'context_zh'):
                if existing[field] is not None and row[field] is not None and existing[field] != row[field]:
                    raise ValueError(f'Refusing to overwrite an existing translation: {key}')
            db.execute('''UPDATE senses SET definition_zh=coalesce(definition_zh,?),context_zh=coalesce(context_zh,?),
                translator='assistant-direct'
                WHERE sense_key=?''', (row['definition_zh'], row['context_zh'], key))


def status(db):
    return dict(db.execute('''SELECT count(*) AS total_senses,
        count(definition_zh) AS translated_senses,
        count(context_zh) AS translated_contexts,
        count(DISTINCT entry_id) AS entries_with_definitions,
        count(DISTINCT CASE WHEN definition_zh IS NOT NULL THEN entry_id END) AS touched_entries
        FROM senses''').fetchone())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['prepare', 'consolidate', 'migrate-chinese', 'export', 'import', 'status', 'lookup', 'verify'])
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument('--batch', type=Path)
    parser.add_argument('--limit', type=int, default=100)
    parser.add_argument('--word', action='append', default=[])
    parser.add_argument('--missing-context', action='store_true',
                        help='Export from the beginning: translated definitions with untranslated examples')
    args = parser.parse_args()
    if args.limit < 1:
        parser.error('--limit must be positive')
    if args.missing_context and args.command != 'export':
        parser.error('--missing-context requires export')
    if args.command == 'prepare':
        prepare(args.source, args.output)
    if args.command == 'consolidate':
        consolidate(args.source, args.output)
    with connect(args.output) as db:
        if args.command == 'migrate-chinese':
            migrate_chinese(db)
        if args.command == 'import':
            if args.batch is None:
                parser.error('import requires --batch')
            import_batch(db, args.batch)
        if args.command == 'verify':
            expected = db.execute("SELECT value FROM metadata WHERE key='source_sha256'").fetchone()[0]
            if digest(args.source) != expected:
                raise ValueError('Original dictionary SHA-256 changed')
            original = sqlite3.connect(args.source.resolve().as_uri() + '?mode=ro', uri=True)
            try:
                verify_original_tables(original, db)
            finally:
                original.close()
            if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise ValueError('Supplement integrity check failed')
        if args.command in ('export', 'lookup'):
            if args.command == 'export':
                rows = export_pending(db, args.limit, args.word, args.missing_context)
                payload = json.dumps(rows, ensure_ascii=False, indent=2) + '\n'
                if args.batch:
                    args.batch.write_text(payload)
                    prompt = write_ai_prompt(args.batch, args.output, args.missing_context, args.limit, args.word)
                    print(json.dumps({'exported': len(rows), 'batch': str(args.batch),
                                      'ai_prompt': str(prompt)}, ensure_ascii=False))
                else:
                    print(payload, end='')
                return
            query = 'SELECT * FROM senses WHERE 1=1'
            params = []
            if args.word:
                query += ' AND normalized_headword IN (' + ','.join('?' for _ in args.word) + ')'
                params.extend(args.word)
            query += ' ORDER BY entry_id,sense_index LIMIT ?'
            params.append(args.limit)
            rows = [dict(row) for row in db.execute(query, params)]
            payload = json.dumps(rows, ensure_ascii=False, indent=2) + '\n'
            if args.batch:
                args.batch.write_text(payload)
            else:
                print(payload, end='')
        else:
            print(json.dumps(status(db), ensure_ascii=False))


if __name__ == '__main__':
    main()
