"""Convert the pinned wordfreq English cBpack into server-only frequency bins.

Usage: python3 scripts/build-word-frequency.py /path/to/large_en.msgpack.gz
Source and download command: docs/word-frequency.md. No Python packages required.
"""
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys

SOURCE_SHA256 = "dffae8066b78dce0a6667cf5f58e567054f902674667090a7ac8a8a44628b05c"


def decode_cbpack(data):
    # The pinned cBpack uses only unsigned fixints, UTF-8 strings, arrays and maps.
    offset = 0

    def take(size):
        nonlocal offset
        result = data[offset:offset + size]
        if len(result) != size:
            raise ValueError("Truncated MessagePack")
        offset += size
        return result

    def read():
        kind = take(1)[0]
        if kind < 0x80:
            return kind
        if 0x80 <= kind <= 0x8f:
            return {read(): read() for _ in range(kind & 0x0f)}
        if 0x90 <= kind <= 0x9f:
            return [read() for _ in range(kind & 0x0f)]
        if 0xa0 <= kind <= 0xbf:
            return take(kind & 0x1f).decode("utf-8")
        if kind in (0xd9, 0xda, 0xdb):
            size = int.from_bytes(take({0xd9: 1, 0xda: 2, 0xdb: 4}[kind]), "big")
            return take(size).decode("utf-8")
        if kind in (0xdc, 0xdd):
            size = int.from_bytes(take(2 if kind == 0xdc else 4), "big")
            return [read() for _ in range(size)]
        raise ValueError(f"Unexpected MessagePack type: {kind:#x}")

    result = read()
    if offset != len(data) or result[0] != {"format": "cB", "version": 1}:
        raise ValueError("Unexpected cBpack format")
    return result[1:]


def main():
    raw = Path(sys.argv[1]).read_bytes()
    if hashlib.sha256(raw).hexdigest() != SOURCE_SHA256:
        raise ValueError("Source checksum mismatch; do not silently change datasets")
    bins = decode_cbpack(gzip.decompress(raw))
    # Preserve exact word-form frequencies. Do not aggregate lemmas or synthesize phrases.
    bins = [" ".join(word for word in words if len(word) <= 100 and re.fullmatch(r"[a-z][a-z'’.\-]*", word)) for words in bins]
    output = Path(__file__).resolve().parents[1] / "server/data/wordfreq-en.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(bins, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {sum(len(words.split()) for words in bins):,} spellings to {output.relative_to(output.parents[2])}")


if __name__ == "__main__":
    main()
