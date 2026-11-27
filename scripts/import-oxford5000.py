"""Build the local word pool from an Oxford 3000/5000 HTML download.

curl -L --fail https://www.oxfordlearnersdictionaries.co.uk/wordlists/oxford3000-5000 -o /tmp/oxford.html
python3 scripts/import-oxford5000.py /tmp/oxford.html
"""
import hashlib
import json
import sys
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin

SOURCE = 'https://www.oxfordlearnersdictionaries.co.uk/wordlists/oxford3000-5000'
LEVELS = {'a1', 'a2', 'b1', 'b2', 'c1'}


class WordListParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.words = {}
        self.row = None
        self.in_pos = False
        self.entry_count = 0

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'li' and 'data-hw' in attrs and attrs.get('data-ox5000') in LEVELS:
            self.row = {'lemma': attrs['data-hw'].strip().lower().rstrip('™®').strip(), 'partOfSpeech': '',
                        'level': attrs['data-ox5000'].upper(), 'oxford3000': 'data-ox3000' in attrs, 'url': ''}
        if self.row is not None:
            if tag == 'a':
                self.row['url'] = urljoin(SOURCE, attrs.get('href', ''))
            if tag == 'span' and attrs.get('class') == 'pos':
                self.in_pos = True

    def handle_data(self, data):
        if self.row is not None and self.in_pos:
            self.row['partOfSpeech'] += data

    def handle_endtag(self, tag):
        if tag == 'span':
            self.in_pos = False
        if tag == 'li' and self.row is not None:
            row, self.row = self.row, None
            lemma = row.pop('lemma')
            row['partOfSpeech'] = row['partOfSpeech'].strip()
            if not lemma or not row['partOfSpeech'] or '/definition/english/' not in row['url']:
                raise ValueError('Unexpected Oxford word record')
            self.words.setdefault(lemma, {'lemma': lemma, 'entries': []})['entries'].append(row)
            self.entry_count += 1


def main():
    raw = Path(sys.argv[1]).read_bytes()
    parser = WordListParser()
    parser.feed(raw.decode('utf-8'))
    if not 4800 <= len(parser.words) <= 5500 or parser.entry_count < len(parser.words):
        raise ValueError('Word list is incomplete; refusing to replace the saved pool')
    dataset = {'name': 'Oxford 5000', 'edition': 'English', 'source': SOURCE,
               'fetchedAt': datetime.now(timezone.utc).isoformat(),
               'sourceSha256': hashlib.sha256(raw).hexdigest(), 'entryCount': parser.entry_count,
               'words': sorted(parser.words.values(), key=lambda word: word['lemma'])}
    target = Path(__file__).resolve().parents[1] / 'public/data/oxford-5000.json'
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(dataset, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'Saved {len(dataset["words"])} distinct spellings, {parser.entry_count} part-of-speech entries to {target}')


if __name__ == '__main__':
    main()
