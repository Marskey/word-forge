#!/usr/bin/env python3
"""Fill missing Oxford examples from Tatoeba's attributed weekly English export."""
import argparse
import bz2
import importlib.util
import json
from datetime import date, datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = 'https://downloads.tatoeba.org/exports/per_language/eng/eng_sentences_detailed.tsv.bz2'
CC0_SOURCE = 'https://downloads.tatoeba.org/exports/per_language/eng/eng_sentences_CC0.tsv.bz2'
spec = importlib.util.spec_from_file_location('oxford_import', Path(__file__).with_name('import-oxford-examples.py'))
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)


def supplement(pack, input_path, cc0_path, snapshot_date):
    targets = {helpers.normalize(lemma): lemma for lemma in pack['missingLemmas']}
    patterns = {key: helpers.target_pattern(lemma) for key, lemma in targets.items()}
    phrases = [key for key in targets if ' ' in key]
    candidates = {lemma: {} for lemma in targets.values()}
    cc0 = set()
    with bz2.open(cc0_path, 'rt', encoding='utf-8') as stream:
        for line in stream:
            fields = line.rstrip('\n').split('\t')
            if len(fields) != 4 or not fields[0].isdigit() or fields[1] != 'eng':
                raise ValueError('Invalid Tatoeba CC0 export row; existing bundle was not changed.')
            cc0.add(fields[0])
    lines = 0
    with bz2.open(input_path, 'rt', encoding='utf-8') as stream:
        for lines, line in enumerate(stream, 1):
            fields = line.rstrip('\n').split('\t')
            if len(fields) != 6 or not fields[0].isdigit() or fields[1] != 'eng':
                raise ValueError('Invalid Tatoeba detailed export row; existing bundle was not changed.')
            identifier, _, text, owner, _, _ = fields
            text = text.strip()
            if not owner or owner == '\\N':
                continue
            words = helpers.sentence_words(text)
            if not words:
                continue
            possible = {helpers.normalize(word) for word in words} & targets.keys()
            possible.update(key for key in phrases if patterns[key].search(text))
            for key in possible:
                if not patterns[key].search(text):
                    continue
                lemma = targets[key]
                is_cc0 = identifier in cc0
                candidate = {'text': text, 'forms': [], 'partOfSpeech': '', 'definition': '', 'source': {
                    'name': 'Tatoeba', 'url': f'https://tatoeba.org/en/sentences/show/{identifier}', 'author': owner,
                    'licenseName': 'CC0 1.0' if is_cc0 else 'CC BY 2.0 FR',
                    'licenseUrl': 'https://creativecommons.org/publicdomain/zero/1.0/' if is_cc0 else 'https://creativecommons.org/licenses/by/2.0/fr/',
                }}
                score = (abs(len(words) - 10), len(text), int(identifier))
                normalized = helpers.normalize(text)
                previous = candidates[lemma].get(normalized)
                if previous is None or score < previous[0]:
                    candidates[lemma][normalized] = (score, candidate)
                candidates[lemma] = dict(sorted(candidates[lemma].items(), key=lambda item: item[1][0])[:3])
    added = [{'lemma': lemma, 'examples': [example for _, example in sorted(values.values(), key=lambda item: item[0])]}
             for lemma, values in candidates.items() if values]
    if not added:
        return pack, 0
    by_lemma = {word['lemma']: word for word in [*pack['words'], *added]}
    # Preserve the original pool's alphabetical order independently of corpus row order.
    pack['words'] = [by_lemma[lemma] for lemma in sorted(by_lemma)]
    pack['missingLemmas'] = [lemma for lemma in pack['missingLemmas'] if lemma not in by_lemma]
    pack['coveredWordCount'] = len(pack['words'])
    pack['exampleCount'] = sum(len(word['examples']) for word in pack['words'])
    pack['generatedAt'] = datetime.now(timezone.utc).isoformat()
    pack.setdefault('supplements', []).append({
        'name': 'Tatoeba', 'url': SOURCE, 'sha256': helpers.file_sha256(input_path), 'snapshotDate': snapshot_date,
        'entryCount': lines, 'coveredWordCount': len(added), 'exampleCount': sum(len(word['examples']) for word in added),
        'licenseIndex': {'url': CC0_SOURCE, 'sha256': helpers.file_sha256(cc0_path)},
    })
    return pack, len(added)


def fill_authored(pack, path):
    data = json.loads(path.read_text())
    if data.get('version') != 1 or data.get('generator') != 'OpenAI':
        raise ValueError('Invalid authored example provenance; existing bundle was not changed.')
    missing = set(pack['missingLemmas'])
    added = []
    for word in data['words']:
        if word['lemma'] not in missing:
            continue
        if not 1 <= len(word['examples']) <= 3:
            raise ValueError('Invalid authored example count.')
        for example in word['examples']:
            if example.get('forms') != [] or not helpers.sentence_words(example['text']) or not helpers.target_pattern(word['lemma']).search(example['text']):
                raise ValueError('Authored sentence does not contain its target.')
            if example['source'] != {'name': 'WordForge 自编例句（AI 生成）', 'url': '/data/oxford-example-supplement.json', 'author': 'WordForge'}:
                raise ValueError('Authored examples must be explicitly labeled AI-generated.')
        added.append(word)
        missing.remove(word['lemma'])
    if added:
        pack['words'] = sorted([*pack['words'], *added], key=lambda word: word['lemma'])
        pack['missingLemmas'] = sorted(missing)
        pack['coveredWordCount'] = len(pack['words'])
        pack['exampleCount'] = sum(len(word['examples']) for word in pack['words'])
        pack['generatedAt'] = datetime.now(timezone.utc).isoformat()
        pack.setdefault('supplements', []).append({'name': 'WordForge 自编例句（AI 生成）', 'url': '/data/oxford-example-supplement.json',
            'sha256': helpers.file_sha256(path), 'coveredWordCount': len(added), 'exampleCount': sum(len(word['examples']) for word in added), 'generator': data['generator']})
    return pack, len(added)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', nargs='?', type=Path, help='eng_sentences_detailed.tsv.bz2')
    parser.add_argument('--cc0', type=Path, help='eng_sentences_CC0.tsv.bz2 from the same export')
    parser.add_argument('--snapshot-date')
    parser.add_argument('--authored', type=Path, help='Explicitly labeled project-authored fallback examples')
    parser.add_argument('--bundle', type=Path, default=ROOT / 'public/data/oxford-5000-examples.json')
    parser.add_argument('--report', type=Path, default=ROOT / 'docs/oxford-example-coverage.json')
    args = parser.parse_args()
    if not args.input and not args.authored:
        parser.error('Provide a Tatoeba input and/or --authored examples.')
    if args.input:
        if not args.cc0 or not args.snapshot_date:
            parser.error('Tatoeba input requires --cc0 and --snapshot-date.')
        date.fromisoformat(args.snapshot_date)
    pack = json.loads(args.bundle.read_text())
    if not pack['missingLemmas']:
        print('All Oxford words already have examples; bundle unchanged.')
        return
    added = 0
    if args.input:
        pack, count = supplement(pack, args.input, args.cc0, args.snapshot_date)
        added += count
    if args.authored:
        pack, count = fill_authored(pack, args.authored)
        added += count
    if not added:
        print('No additional suitable examples found; bundle unchanged.')
        return
    temporary = args.bundle.with_suffix('.json.tmp')
    temporary.write_text(json.dumps(pack, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    temporary.replace(args.bundle)
    args.report.write_text(json.dumps({key: value for key, value in pack.items() if key != 'words'}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f"Added {added:,} words; coverage {pack['coveredWordCount']:,}/{pack['wordCount']:,}; remaining {len(pack['missingLemmas']):,}.")


if __name__ == '__main__':
    main()
