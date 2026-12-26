"""Offline tests for the batch translator. Run with python3 -m unittest discover -s tests."""
import importlib.util
import sqlite3
import unittest
from argparse import Namespace
from pathlib import Path
from unittest.mock import patch

script = Path(__file__).resolve().parents[1] / "scripts" / "translate-merriam-webster.py"
spec = importlib.util.spec_from_file_location("translator", script)
translator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(translator)


def reply(content):
    return {"choices": [{"finish_reason": "stop", "message": {"content": content}}],
            "usage": {"prompt_tokens": 30, "completion_tokens": 10}}


class TranslationTest(unittest.TestCase):
    def test_inequality_symbols_are_plain_text(self):
        self.assertEqual(translator.parse_translations('{"1":"不等式（如 <、>、≠）"}', 1),
                         ["不等式（如 <、>、≠）"])
        with self.assertRaises(ValueError):
            translator.parse_translations('{"1":"<b>不等式</b>"}', 1)

    def test_rejects_invalid_or_ambiguous_translations(self):
        for content in ['{"1":"跑","1":"跑"}', '{"2":"跑"}', '{"1":"run"}', '{"1":null}', '{}']:
            with self.assertRaises(ValueError):
                translator.parse_translations(content, 1)

    @patch.dict("os.environ", {translator.KEY: "dummy"})
    @patch.object(translator, "request")
    def test_only_missing_or_changed_definitions_are_sent(self, request):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            ATTACH DATABASE ':memory:' AS source;
            CREATE TABLE source.entries(id,word);
            CREATE TABLE source.parts(entry_id,section,pos,kind,seq,text);
            INSERT INTO source.entries VALUES(1,'run');
            INSERT INTO source.parts VALUES
                (1,'collegiate','verb','dt',1,'move quickly'),
                (1,'collegiate','verb','dt',2,'manage'),
                (1,'collegiate','verb','vi',2,'run a business'),
                (1,'thesaurus','verb','dt',1,'go quickly');
        """)
        args = Namespace(section="collegiate", kind="dt", limit=-1, status=False, workers=1, batch_size=64)
        request.return_value = reply('{"2":"经营","1":"跑"}')
        translator.run(db, args)
        self.assertEqual(request.call_args.args[0][1][-1], "run a business")
        self.assertEqual(db.execute("SELECT seq,zh FROM translations ORDER BY seq").fetchall(),
                         [(1, "跑"), (2, "经营")])
        translator.run(db, args)
        request.assert_called_once()
        db.execute("UPDATE source.parts SET text='operate' WHERE text='manage'")
        request.return_value = reply('{"1":"运转"}')
        translator.run(db, args)
        self.assertEqual([r[2] for r in request.call_args.args[0]], [2])
        self.assertEqual(db.execute("SELECT seq,zh FROM translations ORDER BY seq").fetchall(),
                         [(1, "跑"), (2, "运转")])
        self.assertEqual(db.execute("SELECT sum(prompt_tokens+completion_tokens) FROM usage").fetchone(), (80,))

    @patch.object(translator, "request")
    def test_split_malformed_batches_instead_of_shifting_senses(self, request):
        rows = [(1, "collegiate", i, "run", "verb", text, None)
                for i, text in enumerate(["move quickly", "manage"], 1)]
        request.side_effect = [reply('{}'), reply('{}'), reply('{"1":"跑"}'), reply('{"1":"经营"}')]
        saved, tokens = translator.translate(rows)
        self.assertEqual([r[6] for r in saved], ["跑", "经营"])
        self.assertEqual(tokens, [120, 40])
