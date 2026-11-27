import importlib.util
from pathlib import Path
import sqlite3
import tempfile
import unittest
import xml.etree.ElementTree as ET

spec = importlib.util.spec_from_file_location('pronunciation_override', Path(__file__).resolve().parents[1] / 'scripts/replace-oxford-chinese-pronunciation.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
NS = module.NS


def entry(body):
    return f'<d:entry xmlns:d="{NS}">{body}</d:entry>'


def source_group(key, respelling):
    return f'<span class="prx" dialect="AmE" prlexid="{key}"> | <span class="ph t_respell" d:prn="US">{respelling}</span><span class="ph t_IPA" d:prn="IPA">source IPA</span> | </span>'


def chinese_group(key, ipa, dialect='AmE'):
    return f'<span class="prx" dialect="{dialect}" prlexid="{key}"><span>{dialect} </span><span class="ph" d:prn="UK_IPA solitary" soundFile="original-audio">{ipa}<d:prn/></span></span>'


class PronunciationOverrideTest(unittest.TestCase):
    def test_complete_run_keeps_byte_exact_backup_and_changes_only_target(self):
        with tempfile.TemporaryDirectory() as directory:
            source, target, backup = [Path(directory) / name for name in ('source.sqlite3', 'target.sqlite3', 'backup.sqlite3')]
            for path, xml in [(source, entry(source_group('key', 'lēd'))),
                              (target, entry(chinese_group('gb', 'British', 'BrE') + chinese_group('key', 'lid') + '<span>中文释义</span>'))]:
                with sqlite3.connect(path) as db:
                    db.execute('CREATE TABLE entries(id INTEGER PRIMARY KEY,headword,xml,plain_text,xml_sha256)')
                    db.execute('CREATE TABLE export_metadata(key PRIMARY KEY,value)')
                    db.execute('INSERT INTO entries VALUES (1,?,?,?,?)', ('lead', xml, 'original text', 'original hash'))
                with sqlite3.connect(path) as db:
                    db.execute("INSERT INTO export_metadata VALUES ('original','preserved')")
            original_source, original_target = source.read_bytes(), target.read_bytes()
            module.run(source, target, backup)
            self.assertEqual(source.read_bytes(), original_source)
            self.assertEqual(backup.read_bytes(), original_target)
            with sqlite3.connect(target) as db:
                xml, text = db.execute('SELECT xml,plain_text FROM entries').fetchone()
                self.assertIn('lēd', text)
                self.assertIn('lid', text)
                self.assertIn('中文释义', text)
                self.assertNotIn('British', xml)
            with self.assertRaisesRegex(ValueError, 'Backup already exists'):
                module.run(source, target, backup)

    def index(self, entries):
        with sqlite3.connect(':memory:') as db:
            db.execute('CREATE TABLE entries(id,headword,xml)')
            db.executemany('INSERT INTO entries VALUES (?,?,?)', entries)
            return module.source_groups(db)

    def test_homographs_use_pronunciation_ids_and_preserve_ipa_and_definitions(self):
        groups = self.index([(1, 'lead', entry(source_group('guide', 'lēd'))),
                             (2, 'lead', entry(source_group('metal', 'led')))])
        for key, ipa, respelling in [('guide', 'lid', 'lēd'), ('metal', 'lɛd', 'led')]:
            original = entry(chinese_group(key + '-gb', 'British', 'BrE') + chinese_group(key, ipa) + '<span class="trans">中文释义</span><span class="ex">unchanged example</span>')
            updated, changes, skipped = module.transform(original, groups)
            root = ET.fromstring(updated)
            self.assertNotIn('British', updated)
            self.assertEqual([c['action'] for c in changes], ['removed_BrE', 'added_NOAD'])
            self.assertEqual(skipped, [])
            self.assertIn(chinese_group(key, ipa).split('<span class="ph"')[1], updated)
            self.assertIn('<span class="trans">中文释义</span><span class="ex">unchanged example</span>', updated)
            override = next(n for n in root.iter() if n.get('data-pronunciation-system'))
            self.assertIn(respelling, ''.join(override.itertext()))
            self.assertNotIn('source IPA', updated)
            self.assertIn('NOAD', ''.join(root.itertext()))
            self.assertIn('IPA', ''.join(root.itertext()))

    def test_missing_and_ambiguous_sources_retain_original_american_ipa(self):
        groups = self.index([(1, 'x', entry(source_group('ambiguous', 'first'))),
                             (2, 'x', entry(source_group('ambiguous', 'second')))])
        for key, reason in [('missing', 'no_source'), ('ambiguous', 'ambiguous')]:
            xml = entry(chinese_group(key, 'original'))
            updated, changes, skipped = module.transform(xml, groups)
            self.assertEqual(updated, xml)
            self.assertEqual(changes, [])
            self.assertEqual(skipped, [{'prlexid': key, 'reason': reason}])

    def test_all_source_variants_survive_and_unrelated_ipa_is_not_changed(self):
        group = source_group('both', 'variant one').replace('</span><span class="ph t_IPA"', '</span> or <span class="ph t_respell" d:prn="US">variant two</span><span class="ph t_IPA"')
        groups = self.index([(1, 'read', entry(group)), (2, 'read', entry(group))])
        inflection = '<span class="inf">read</span><span class="ph">red</span>'
        updated, _, _ = module.transform(entry(chinese_group('both', 'rid') + inflection), groups)
        self.assertIn('variant one', updated)
        self.assertIn('variant two', updated)
        self.assertIn(inflection, updated)


if __name__ == '__main__':
    unittest.main()
