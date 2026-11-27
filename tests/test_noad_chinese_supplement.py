"""Run with python3 -m unittest discover -s tests -p 'test_noad_chinese*.py'."""
import importlib.util
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    'noad_chinese', Path(__file__).parents[1] / 'scripts/supplement-noad-chinese.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

XML = '''<entry id="root"><span class="se1" id="v"><span class="pos">verb</span>
<span id="s1"><span class="df">first <b>meaning</b></span></span>
<span id="s2"><span class="df">second meaning</span></span></span>
<span class="subEntry" id="p"><span class="header"><span class="l">a phrase</span></span>
<span id="ps"><span class="df">phrase meaning</span></span></span></entry>'''


class SupplementTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.source = Path(self.directory.name) / 'source.sqlite3'
        self.output = Path(self.directory.name) / 'source.zh.sqlite3'
        with sqlite3.connect(self.source) as db:
            db.execute('CREATE TABLE entries (id INTEGER PRIMARY KEY, source_entry_id, headword, normalized_headword, xml)')
            db.execute('INSERT INTO entries VALUES (?,?,?,?,?)', (1, 'root', 'test', 'test', XML))
            db.execute('CREATE INDEX entries_headword ON entries(normalized_headword)')
            db.execute('CREATE TABLE dictionaries (id TEXT PRIMARY KEY, info_plist BLOB)')
            db.execute('INSERT INTO dictionaries VALUES (?,?)', ('noad', b'\x00\xfforiginal-plist'))
            db.execute('CREATE TABLE aliases (normalized TEXT PRIMARY KEY, entry_id INTEGER) WITHOUT ROWID')
            db.execute('INSERT INTO aliases VALUES (?,?)', ('test', 1))
            db.execute('CREATE TABLE export_metadata (key TEXT PRIMARY KEY, value TEXT)')
            db.execute('INSERT INTO export_metadata VALUES (?,?)', ('manifest', '{"original":true}'))
        self.original = self.source.read_bytes()
        module.prepare(self.source, self.output)
        self.db = module.connect(self.output)
        self.addCleanup(self.db.close)
        self.rows = [dict(r) for r in self.db.execute('SELECT * FROM senses ORDER BY sense_index')]

    def batch(self, rows):
        path = Path(self.directory.name) / 'batch.json'
        path.write_text(json.dumps(rows))
        return path

    def test_extraction_keeps_distinct_senses_nested_phrase_and_original_bytes(self):
        self.assertEqual([r['definition_en'] for r in self.rows],
                         ['first meaning', 'second meaning', 'phrase meaning'])
        self.assertEqual([r['part_of_speech'] for r in self.rows], ['verb', 'verb', ''])
        self.assertEqual(self.rows[2]['phrase'], 'a phrase')
        self.assertNotIn('second meaning', self.rows[0]['context_en'])
        self.assertEqual(len({r['sense_key'] for r in self.rows}), 3)
        self.assertEqual(self.source.read_bytes(), self.original)
        self.assertEqual(module.digest(self.source), self.db.execute(
            "SELECT value FROM metadata WHERE key='source_sha256'").fetchone()[0])

    def test_resume_is_idempotent_and_does_not_overwrite(self):
        row = dict(self.rows[0], definition_zh='第一个含义。；第一义', context_zh=None)
        path = self.batch([row])
        module.import_batch(self.db, path)
        module.import_batch(self.db, path)
        self.assertEqual(module.status(self.db)['translated_senses'], 1)
        with self.assertRaisesRegex(ValueError, 'overwrite'):
            module.import_batch(self.db, self.batch([dict(row, definition_zh='改写')]))
        self.assertEqual(self.source.read_bytes(), self.original)

    def test_example_translation_can_be_added_without_replacing_definition(self):
        row = dict(self.rows[0], definition_zh='第一个含义。；第一义', context_zh=None)
        module.import_batch(self.db, self.batch([row]))
        row['context_zh'] = '例句的中文译文。'
        module.import_batch(self.db, self.batch([row]))
        actual = self.db.execute('SELECT definition_zh,context_zh FROM senses WHERE sense_key=?',
                                 (row['sense_key'],)).fetchone()
        self.assertEqual(tuple(actual), ('第一个含义。；第一义', '例句的中文译文。'))
        self.assertEqual(module.status(self.db)['translated_senses'], 1)
        self.assertEqual(module.status(self.db)['translated_contexts'], 1)
        with self.assertRaisesRegex(ValueError, 'Example context mismatch'):
            module.import_batch(self.db, self.batch([dict(row, context_en='different examples')]))

    def test_missing_context_export_starts_at_beginning_and_skips_completed_or_no_examples(self):
        xml = XML.replace('<span class="df">second meaning</span>',
                          '<span class="df">second meaning</span><span class="ex">An example.</span>')
        with self.db:
            self.db.execute('UPDATE entries SET xml=?', (xml,))
        module.import_batch(self.db, self.batch([
            dict(r, definition_zh='已有释义；简义', context_zh=None) for r in self.rows[:2]]))
        pending = module.export_pending(self.db, 1, missing_context=True)
        self.assertEqual(len(pending), 1)
        self.assertEqual(pending[0]['sense_key'], self.rows[1]['sense_key'])
        self.assertEqual(pending[0]['examples_en'], ['An example.'])
        self.assertEqual(pending[0]['definition_zh'], '已有释义；简义')
        pending[0]['context_zh'] = '一个例句。'
        module.import_batch(self.db, self.batch(pending))
        self.assertEqual(module.export_pending(self.db, 10, missing_context=True), [])
        self.assertEqual(module.export_pending(self.db, 10)[0]['sense_key'], self.rows[2]['sense_key'])

    def test_example_export_does_not_mix_nested_senses(self):
        xml = '''<entry id="e"><span id="outer"><span class="df">outer</span>
            <span class="ex">Outer example.</span><span id="inner"><span class="df">inner</span>
            <span class="ex">Inner example.</span></span></span></entry>'''
        examples = module.extract_sense_examples(xml)
        self.assertEqual(examples, {'outer/df/1': ['Outer example.'], 'inner/df/2': ['Inner example.']})

    def test_context_export_writes_ai_instructions(self):
        batch = Path(self.directory.name) / 'pending.json'
        prompt = module.write_ai_prompt(batch, self.output, True)
        instructions = prompt.read_text()
        self.assertIn(str(batch), instructions)
        self.assertIn('保留 definition_zh', instructions)
        self.assertIn('examples_en', instructions)
        self.assertIn('import --output', instructions)

    def test_invalid_batch_rolls_back_and_rejects_misaligned_english(self):
        rows = [dict(r, definition_zh='中文翻译。；中文', context_zh=None) for r in self.rows[:2]]
        rows[1]['definition_en'] = 'wrong source sense'
        with self.assertRaisesRegex(ValueError, 'Source mismatch'):
            module.import_batch(self.db, self.batch(rows))
        self.assertEqual(module.status(self.db)['translated_senses'], 0)
        rows[1]['definition_en'] = self.rows[1]['definition_en']
        rows[1]['definition_zh'] = 'English only'
        with self.assertRaisesRegex(ValueError, 'Missing Chinese'):
            module.import_batch(self.db, self.batch(rows))
        self.assertEqual(module.status(self.db)['translated_senses'], 0)

    def test_existing_supplement_cannot_be_reinitialized(self):
        with self.assertRaisesRegex(ValueError, 'already exists'):
            module.prepare(self.source, self.output)
        self.assertEqual(module.status(self.db)['total_senses'], 3)

    def test_copy_preserves_all_original_tables_and_works_without_source(self):
        with sqlite3.connect(self.source) as original:
            module.verify_original_tables(original, self.db)
        self.source.rename(self.source.with_suffix('.unavailable'))
        self.assertEqual(self.db.execute('SELECT xml FROM entries').fetchone()[0], XML)
        self.assertEqual(self.db.execute('SELECT info_plist FROM dictionaries').fetchone()[0],
                         b'\x00\xfforiginal-plist')
        self.assertEqual(self.db.execute('SELECT entry_id FROM aliases').fetchone()[0], 1)
        self.assertEqual(self.db.execute('SELECT value FROM export_metadata').fetchone()[0],
                         '{"original":true}')
        module.import_batch(self.db, self.batch([
            dict(self.rows[0], definition_zh='第一个含义。；第一义', context_zh=None)]))
        row = self.db.execute('''SELECT e.xml,s.definition_zh,s.context_zh
            FROM entries e JOIN senses s ON s.entry_id=e.id
            WHERE s.sense_key=?''', (self.rows[0]['sense_key'],)).fetchone()
        self.assertEqual(tuple(row), (XML, '第一个含义。；第一义', None))

    def test_consolidation_preserves_all_existing_translations_and_original_data(self):
        module.import_batch(self.db, self.batch([
            dict(self.rows[0], definition_zh='第一个含义。；第一义', context_zh=None)]))
        legacy = Path(self.directory.name) / 'legacy.sqlite3'
        with sqlite3.connect(legacy) as old:
            for name in ('metadata', 'senses'):
                old.execute(self.db.execute('SELECT sql FROM sqlite_master WHERE name=?', (name,)).fetchone()[0])
                rows = self.db.execute(f'SELECT * FROM "{name}"')
                old.executemany(f'INSERT INTO "{name}" VALUES (' + ','.join('?' for _ in rows.description) + ')', rows)
            old.execute("UPDATE metadata SET value='1' WHERE key='schema_version'")
            before = old.execute('SELECT * FROM senses ORDER BY sense_key').fetchall()
        module.consolidate(self.source, legacy)
        with sqlite3.connect(legacy) as combined, sqlite3.connect(self.source) as original:
            module.verify_original_tables(original, combined)
            self.assertEqual(combined.execute('SELECT * FROM senses ORDER BY sense_key').fetchall(), before)
            self.assertEqual(combined.execute("SELECT value FROM metadata WHERE key='schema_version'").fetchone()[0], '3')
        self.assertEqual(self.source.read_bytes(), self.original)

    def test_verification_detects_modified_original_data_in_copy(self):
        with self.db:
            self.db.execute("UPDATE entries SET xml='changed'")
        with sqlite3.connect(self.source) as original:
            with self.assertRaisesRegex(ValueError, 'data mismatch: entries'):
                module.verify_original_tables(original, self.db)

    def test_failed_prepare_does_not_publish_partial_copy(self):
        with sqlite3.connect(self.source) as original:
            original.execute("UPDATE entries SET xml='<broken'")
        failed = Path(self.directory.name) / 'failed.sqlite3'
        with self.assertRaises(module.ET.ParseError):
            module.prepare(self.source, failed)
        self.assertFalse(failed.exists())
        self.assertEqual(list(failed.parent.glob(failed.name + '.*.tmp')), [])


if __name__ == '__main__':
    unittest.main()
