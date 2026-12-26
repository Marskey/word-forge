"""Export the extracted Android SQLite dictionary to private, content-addressed shards."""
import argparse
import gzip
import hashlib
import json
import re
import sqlite3
import unicodedata
from itertools import groupby
from pathlib import Path

BUCKETS = 64


def normalize(word):
    value = unicodedata.normalize("NFKC", word).lower().replace("ß", "ss").replace("ς", "σ")
    return " ".join(value.replace("’", "'").replace("‘", "'").split())


def bucket(key):
    value = 2166136261
    for byte in key.encode():
        value = ((value ^ byte) * 16777619) & 0xffffffff
    return value % BUCKETS


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()


def export(db, output, translations=None, require_complete=False):
    shards = [{"entries": {}, "forms": {}} for _ in range(BUCKETS)]
    heads = {}
    # The audio table also contains inflections and derivatives. Only the first
    # headword's own pronunciation can be offered for an exact spelling.
    for ident, word, html in db.execute("SELECT id,word,substr(html,1,2048) FROM entries ORDER BY id"):
        key = normalize(word)
        entry = {"id": ident, "headword": word, "collegiate": [], "thesaurus": []}
        attributes = html.partition("class='word-attributes'>")[2].partition("</div></div>")[2].partition("</div><div class=")[0]
        match = re.search(r"x-mw://play/[^/']+/([a-zA-Z0-9_-]+)'", attributes)
        if match:
            entry["audioId"] = match[1]
        heads[ident] = (key, entry)
        shards[bucket(key)]["entries"].setdefault(key, []).append(entry)

    counts = {"dt": 0, "vi": 0, "cxs": 0}
    missing = 0
    if translations:
        db.execute("ATTACH DATABASE ? AS zh", (translations.resolve().as_uri() + "?mode=ro",))
        parts = db.execute("SELECT 1 FROM zh.sqlite_master WHERE type='table' AND name='part_translations'").fetchone()
        join = """LEFT JOIN parts s ON p.kind='vi' AND s.entry_id=p.entry_id AND s.section=p.section
              AND s.seq=p.seq AND s.kind='dt'
            LEFT JOIN zh.part_translations x ON p.kind IN ('vi','cxs') AND x.part_id=p.rowid
              AND x.kind=p.kind AND x.section=p.section AND x.seq=p.seq AND x.word=e.word COLLATE BINARY
              AND x.pos IS p.pos AND x.original=p.text AND x.context IS s.text""" if parts else ""
        zh_column = "coalesce(t.zh,x.zh)" if parts else "t.zh"
        rows = db.execute(f"""SELECT p.entry_id,p.section,p.pos,p.kind,p.text,{zh_column}
            FROM parts p JOIN entries e ON e.id=p.entry_id
            LEFT JOIN zh.translations t ON p.kind='dt' AND t.entry_id=p.entry_id
              AND t.section=p.section AND t.seq=p.seq AND t.word=e.word COLLATE BINARY
              AND t.pos IS p.pos AND t.definition=p.text
            {join}
            ORDER BY p.entry_id,p.seq,CASE p.kind WHEN 'vi' THEN 1 ELSE 0 END,p.rowid""")
    else:
        rows = db.execute("""SELECT entry_id,section,pos,kind,text,NULL FROM parts
            ORDER BY entry_id,seq,CASE kind WHEN 'vi' THEN 1 ELSE 0 END,rowid""")
    for ident, parts in groupby(rows, lambda row: row[0]):
        entry = heads[ident][1]
        previous = None
        for _, section, pos, kind, text, zh in parts:
            if pos and previous != (section, pos):
                entry[section].append(["pos", pos])
            previous = (section, pos)
            entry[section].append([kind, text, zh] if zh else [kind, text])
            if zh:
                counts[kind] += 1
            elif kind in counts:
                missing += 1

    if require_complete and missing:
        raise ValueError(f"{missing:,} missing translations. Existing pack unchanged.")

    for word, ident in db.execute("SELECT word,entry_id FROM forms ORDER BY is_headword DESC,entry_id,rowid"):
        key = normalize(word)
        shard = shards[bucket(key)]
        if not key or key in shard["entries"]:
            continue
        refs = shard["forms"].setdefault(key, [])
        ref = [heads[ident][0], ident]
        if ref not in refs:
            refs.append(ref)

    if not heads or any(not item["collegiate"] and not item["thesaurus"] for _, item in heads.values()):
        raise ValueError("Missing dictionary entries or definitions")
    output.mkdir(parents=True, exist_ok=True)
    hashes = []
    size = 0
    for shard in shards:
        data = gzip.compress(encode(shard), compresslevel=6, mtime=0)
        digest = hashlib.sha256(data).hexdigest()
        (output / (digest + ".gz")).write_bytes(data)
        hashes.append(digest)
        size += len(data)
    manifest = {"format": 1, "entries": len(heads), "bytes": size, "shards": hashes}
    for kind, key in [("dt", "translatedDefinitions"), ("vi", "translatedExamples"), ("cxs", "translatedReferences")]:
        if counts[kind]:
            manifest[key] = counts[kind]
    temporary = output / "manifest.tmp"
    temporary.write_bytes(encode(manifest))
    temporary.replace(output / "manifest.json")
    print(f"{len(heads):,} entries, {sum(len(s['forms']) for s in shards):,} additional forms, "
          f"{counts['dt']:,} Chinese definitions, {counts['vi']:,} examples, {counts['cxs']:,} references, "
          f"{sum('audioId' in e for _, e in heads.values()):,} headword recordings, "
          f"{size:,} bytes in {len(shards)} shards at {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="dictionary.sqlite or its containing directory")
    parser.add_argument("--output", type=Path, default=Path(".local-data/merriam-webster"))
    parser.add_argument("--translations", type=Path, help="Optional Chinese translation SQLite database")
    parser.add_argument("--require-complete", action="store_true", help="Refuse to publish incomplete translations")
    args = parser.parse_args()
    source = args.source / "dictionary.sqlite" if args.source.is_dir() else args.source
    with sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True) as database:
        export(database, args.output, args.translations, args.require_complete)
