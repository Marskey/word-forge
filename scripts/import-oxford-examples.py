#!/usr/bin/env python3
"""Stream a Kaikki English JSONL dump into a small, attributed Oxford example pack."""
import argparse
import gzip
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = 'https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl.gz'
WORD = re.compile(r"[A-Za-z]+(?:['’‘-][A-Za-z]+)*")
EXCLUDED_TAGS = {'obsolete', 'archaic', 'dated', 'historical', 'rare', 'form-of'}
INFLECTION_TAGS = {'plural', 'singular', 'past', 'present', 'participle', 'comparative', 'superlative'}


def file_sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def normalize(value):
    return ' '.join(value.lower().split()).replace('’', "'").replace('‘', "'")


def target_pattern(value):
    pattern = r'\s+'.join(re.escape(part).replace("'", "['’‘]") for part in normalize(value).split())
    return re.compile(r"(?<![\w'’‘-])" + pattern + r"(?![\w'’‘-])", re.IGNORECASE)


def sentence_words(text):
    words = WORD.findall(text)
    if not 12 <= len(text) <= 250 or not 3 <= len(words) <= 35:
        return []
    if any(mark in text for mark in ['<', '>', '{', '}', '[', ']', '…', 'http', '\ufffd']):
        return []
    return words if re.search(r'''[.!?]["”’']?$''', text) else []


def examples_from_entry(entry, lemma, parts_of_speech):
    if entry.get('lang_code') != 'en' or normalize(entry.get('word', '')) != normalize(lemma):
        return []
    forms = {normalize(form.get('form', '')) for form in entry.get('forms', [])
             if set(form.get('tags', [])) & INFLECTION_TAGS
             and not set(form.get('tags', [])) & (EXCLUDED_TAGS | {'alternative', 'romanization'})
             and re.fullmatch(r"[a-zA-Z][a-zA-Z '’‘.-]{0,99}", form.get('form', ''))}
    patterns = [(form, target_pattern(form)) for form in sorted(forms - {normalize(lemma)})]
    exact = target_pattern(lemma)
    candidates = []
    for sense_index, sense in enumerate(entry.get('senses', [])):
        if set(sense.get('tags', [])) & EXCLUDED_TAGS:
            continue
        for example in sense.get('examples', []):
            # Quoted works may carry a different license from original Wiktionary examples.
            if example.get('type') != 'example' or example.get('ref'):
                continue
            text = example.get('text', '').strip()
            words = sentence_words(text)
            if not words:
                continue
            matched = [form for form, pattern in patterns if pattern.search(text)]
            direct = bool(exact.search(text))
            if not direct and not matched:
                continue
            candidate = {
                'text': text, 'forms': matched,
                'partOfSpeech': entry.get('pos', ''),
                'definition': (sense.get('glosses') or [''])[-1][:1000],
                'source': {
                    'name': 'Wiktionary（经 Kaikki）',
                    'url': f'https://en.wiktionary.org/wiki/{lemma.replace(" ", "_")}#English',
                    'author': 'Wiktionary contributors',
                    'licenseName': 'CC BY-SA 4.0',
                    'licenseUrl': 'https://creativecommons.org/licenses/by-sa/4.0/',
                },
            }
            pos = {'adj': 'adjective', 'adv': 'adverb', 'prep': 'preposition', 'pron': 'pronoun', 'conj': 'conjunction', 'det': 'determiner'}.get(entry.get('pos'), entry.get('pos'))
            score = (pos not in parts_of_speech, sense_index, not direct, abs(len(words) - 12), len(text), text)
            candidates.append((score, candidate))
    return candidates


def import_examples(input_path, pool, source_url, dump_date, source_manifest=None):
    targets = {normalize(word['lemma']): word for word in pool['words']}
    candidates = {word['lemma']: {} for word in pool['words']}
    opener = gzip.open if input_path.suffix == '.gz' else open
    lines = 0
    with opener(input_path, 'rt', encoding='utf-8') as stream:
        for lines, line in enumerate(stream, 1):
            if not line.strip():
                continue
            entry = json.loads(line)
            if entry.get('lang_code') != 'en':
                continue
            target = targets.get(normalize(entry.get('word', '')))
            if not target:
                continue
            lemma = target['lemma']
            for score, candidate in examples_from_entry(entry, lemma, {part['partOfSpeech'] for part in target['entries']}):
                key = normalize(candidate['text'])
                previous = candidates[lemma].get(key)
                if previous is None or score < previous[0]:
                    candidates[lemma][key] = (score, candidate)
            # Keep memory bounded even for common words with many senses.
            candidates[lemma] = dict(sorted(candidates[lemma].items(), key=lambda item: item[1][0])[:3])
            if lines % 100000 == 0:
                print(f'Processed {lines:,} entries', flush=True)
    words = [{'lemma': word['lemma'], 'examples': [candidate for _, candidate in sorted(candidates[word['lemma']].values(), key=lambda item: item[0])]}
             for word in pool['words'] if candidates[word['lemma']]]
    missing = [word['lemma'] for word in pool['words'] if not candidates[word['lemma']]]
    if not words:
        raise ValueError('No suitable Oxford examples found; existing output was not changed.')
    digest = file_sha256(input_path)
    source = {'url': source_url, 'sha256': digest, 'dumpDate': dump_date, 'entryCount': lines}
    if source_manifest:
        source.update(source_manifest)
        source['selectionSha256'] = digest
        for word in words:
            for example in word['examples']:
                example['source']['name'] = 'Wiktionary（经 Wiktextract）'
                example['source']['author'] = 'Wiktionary contributors / Jake Anto'
    return {
        'version': 1, 'generatedAt': datetime.now(timezone.utc).isoformat(),
        'oxfordSourceSha256': pool['sourceSha256'],
        'source': source,
        'wordCount': len(pool['words']), 'coveredWordCount': len(words),
        'exampleCount': sum(len(word['examples']) for word in words),
        'words': words, 'missingLemmas': missing,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path, help='Complete Kaikki JSONL or JSONL.gz file')
    parser.add_argument('--pool', type=Path, default=ROOT / 'public/data/oxford-5000.json')
    parser.add_argument('--output', type=Path, default=ROOT / 'public/data/oxford-5000-examples.json')
    parser.add_argument('--report', type=Path, default=ROOT / 'docs/oxford-example-coverage.json')
    parser.add_argument('--source-url', default=SOURCE)
    parser.add_argument('--dump-date', default='', help='Wiktionary snapshot date stated by Kaikki')
    parser.add_argument('--source-manifest', type=Path, help='Provenance manifest produced by extract-wiktionary-tables.py')
    args = parser.parse_args()
    pool = json.loads(args.pool.read_text())
    source_manifest = json.loads(args.source_manifest.read_text()) if args.source_manifest else None
    data = import_examples(args.input, pool, args.source_url, args.dump_date, source_manifest)
    # A truncated/corrupt gzip fails above, before replacing either artifact.
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix('.json.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    temporary.replace(args.output)
    report = {key: value for key, value in data.items() if key != 'words'}
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f"Saved {data['exampleCount']:,} examples for {data['coveredWordCount']:,}/{data['wordCount']:,} words; missing {len(data['missingLemmas']):,}.")


if __name__ == '__main__':
    main()
