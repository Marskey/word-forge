import importlib.util
import json
import plistlib
import sqlite3
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))


def module(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f'{name}.py')
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


exporter = module('extract-macos-dictionaries')
supplementer = module('supplement-macos-dictionary-index')
index_reader = module('macos_dictionary_index')
FIELDS = ['DCSKeyword', 'DCSHeadword', 'DCSEntryTitle', 'DCSAnchor', 'DCSYomiWord', 'DCSSortKey']
INDEX = {
    'IDXIndexName': 'DCSKeywordIndex', 'IDXIndexDataSizeLength': 2, 'IDXIndexBigEndian': False,
    'TrieAuxiliaryDataOptions': {'HeapDataCompressionType': 3, 'IDXIndexPath': 'KeyText.data'},
    'IDXIndexDataFields': {
        'IDXFixedDataFields': [{'IDXDataFieldName': 'DCSPrivateFlag', 'IDXDataSize': 2}],
        'IDXExternalDataFields': [{'IDXDataFieldName': 'DCSExternalBodyID', 'IDXDataSize': 8, 'IDXIndexName': 'DCSBodyDataIndex'}],
        'IDXVariableDataFields': [{'IDXDataFieldName': field, 'IDXDataSizeLength': 2} for field in FIELDS],
    },
}


def record(keyword, offset=0, headword='', anchor=''):
    raw = struct.pack('<IIH', offset, 0x20, 32)
    for value in [keyword, headword, '', anchor, '', '']:
        encoded = value.encode('utf-16le')
        raw += struct.pack('<H', len(encoded)) + encoded
    return struct.pack('<H', len(raw)) + raw


def group(*records):
    data = struct.pack('<I', len(records)) + b''.join(records)
    return struct.pack('<I', len(data)) + data


def heap(*pages):
    size = 512
    header = bytearray(0x48)
    struct.pack_into('<II', header, 0x40, 8 + size * len(pages), size)
    for page in pages:
        compressed = zlib.compress(page)
        frame = struct.pack('<II', len(compressed) + 4, len(page)) + compressed
        assert len(frame) <= size
        header += frame.ljust(size, b'\0')
    return bytes(header)


def fixture(root, with_index=True):
    package = root / 'Test.dictionary'
    resources = package / 'Contents/Resources'
    resources.mkdir(parents=True)
    xml = [f'<d:entry xmlns:d="http://www.apple.com/DTDs/DictionaryService-1.0.rng" id="lead-{i}" d:title="lead"><span class="semb">{meaning}</span></d:entry>'
           for i, meaning in enumerate(['带领', '铅'])]
    decoded = b''.join(struct.pack('<I', len(value.encode())) + value.encode() for value in xml)
    compressed = zlib.compress(decoded)
    frame = struct.pack('<II', len(compressed) + 4, len(decoded)) + compressed
    header = bytearray(0x60)
    struct.pack_into('<I', header, 0x40, 0x20 + 4 + len(frame))
    struct.pack_into('<I', header, 0x54, 1)
    (resources / 'Body.data').write_bytes(header + struct.pack('<I', len(frame)) + frame)
    metadata = {'CFBundleIdentifier': 'test.dictionary', 'CFBundleName': 'Test', 'IDXDictionaryIndexes': [INDEX] if with_index else []}
    (package / 'Contents/Info.plist').write_bytes(plistlib.dumps(metadata))
    second = 4 + len(xml[0].encode())
    data = heap(group(record('led', headword='lead'), record('led', second, 'lead')),
                group(record('lead on', headword='lead', anchor="xpointer(//*[@id='phrase'])")) + group(record('𠮷', headword='lead')))
    (resources / 'KeyText.data').write_bytes(data)
    (resources / 'KeyText.index').write_bytes(b'trie-fixture')
    return package, data


class KeywordIndexTests(unittest.TestCase):
    def test_fresh_export_preserves_homographs_anchors_and_unicode(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            package, _ = fixture(root)
            database, manifest = root / 'out.sqlite3', root / 'out.json'
            report = exporter.export([package], database, manifest)
            self.assertEqual(report['schemaVersion'], 2)
            self.assertEqual(report['dictionaries'][0]['searchIndex']['recordCount'], 4)
            with sqlite3.connect(database) as c:
                self.assertEqual(c.execute("SELECT count(*) FROM aliases WHERE normalized='led'").fetchone()[0], 2)
                self.assertEqual(c.execute("SELECT count(*) FROM aliases WHERE normalized='𠮷'").fetchone()[0], 1)
                self.assertEqual(c.execute("SELECT anchor FROM search_index WHERE keyword='lead on'").fetchone()[0], "xpointer(//*[@id='phrase'])")
                self.assertEqual(c.execute('PRAGMA foreign_key_check').fetchall(), [])

    def test_supplement_preserves_modified_xml_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            package, _ = fixture(root, with_index=False)
            database, manifest = root / 'out.sqlite3', root / 'out.json'
            exporter.export([package], database, manifest)
            with sqlite3.connect(database) as c:
                c.execute("UPDATE entries SET xml=replace(xml,'带领','自定义标音／释义')")
                before = c.execute('SELECT * FROM entries ORDER BY id').fetchall()
            info = package / 'Contents/Info.plist'
            metadata = plistlib.loads(info.read_bytes())
            metadata['IDXDictionaryIndexes'] = [INDEX]
            info.write_bytes(plistlib.dumps(metadata))
            for _ in range(2):
                supplementer.supplement(database, manifest)
                with sqlite3.connect(database) as c:
                    self.assertEqual(c.execute('SELECT * FROM entries ORDER BY id').fetchall(), before)
                    self.assertEqual(c.execute('SELECT count(*) FROM search_index').fetchone()[0], 4)
                    self.assertEqual(c.execute("SELECT count(*) FROM aliases WHERE normalized='led'").fetchone()[0], 2)
            self.assertEqual(json.loads(manifest.read_text())['databaseSha256'], exporter.file_sha256(database))

    def test_bad_indexes_do_not_replace_a_working_database(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            package, original = fixture(root)
            database, manifest = root / 'out.sqlite3', root / 'out.json'
            exporter.export([package], database, manifest)
            before, report = database.read_bytes(), manifest.read_bytes()
            index = package / 'Contents/Resources/KeyText.data'
            odd_string = bytearray(group(record('led')))
            struct.pack_into('<H', odd_string, 20, 3)
            short_group = bytearray(group(record('led')))
            struct.pack_into('<I', short_group, 0, 5)
            broken_checksum = bytearray(original)
            broken_checksum[0x50] ^= 0xff
            for data in [original[:20], original[:-1], broken_checksum,
                         heap(odd_string), heap(short_group), heap(group(record('led', offset=123456)))]:
                index.write_bytes(data)
                with self.assertRaises(ValueError):
                    supplementer.supplement(database, manifest)
                self.assertEqual(database.read_bytes(), before)
                self.assertEqual(manifest.read_bytes(), report)
            index.write_bytes(original)
            body = package / 'Contents/Resources/Body.data'
            body.write_bytes(body.read_bytes() + b'changed')
            with self.assertRaisesRegex(ValueError, 'does not match'):
                supplementer.supplement(database, manifest)
            self.assertEqual(database.read_bytes(), before)

    def test_rejects_unknown_layout(self):
        with tempfile.TemporaryDirectory() as directory:
            package, _ = fixture(Path(directory))
            bad = {**INDEX, 'IDXIndexBigEndian': True}
            with self.assertRaisesRegex(ValueError, 'Unsupported'):
                list(index_reader.keyword_records(package / 'Contents/Resources/KeyText.data', bad))


if __name__ == '__main__':
    unittest.main()
