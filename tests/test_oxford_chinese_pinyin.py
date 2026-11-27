import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('pinyin_removal', Path(__file__).resolve().parents[1] / 'scripts/remove-oxford-chinese-pinyin.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class PinyinRemovalTest(unittest.TestCase):
    def test_removes_only_marked_nodes_and_preserves_tails_and_phonetics(self):
        xml = '<entry><span class="ph">ˈæp(ə)l</span> NOAD ˈap(ə)l <span class="trans">苹果</span><span class="trans ty_pinyin">píng<em>guǒ</em></span>;例句<span class="ty_pinyin"/>中文</entry>'
        expected = '<entry><span class="ph">ˈæp(ə)l</span> NOAD ˈap(ə)l <span class="trans">苹果</span>;例句中文</entry>'
        self.assertEqual(module.remove_pinyin(xml), (expected, 2))
        self.assertEqual(module.remove_pinyin(expected), (expected, 0))

    def test_nested_marked_nodes_do_not_corrupt_surrounding_xml(self):
        self.assertEqual(module.remove_pinyin('<entry>A<span class="ty_pinyin">x<span class="ty_pinyin">y</span></span>B</entry>'), ('<entry>AB</entry>', 1))


if __name__ == '__main__':
    unittest.main()
