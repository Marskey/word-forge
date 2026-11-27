# Oxford discovery example sentences

The example sentences in `oxford-5000-examples.json` combine original Wiktionary examples, Tatoeba sentences, and six explicitly labeled project-authored AI examples. They are independent of the Oxford word list; no Oxford example sentences or dictionary definitions are included. Credits and licenses are attached per example; do not apply one source's license to the entire mixed bundle.

Original source and contributor histories: each example includes its English Wiktionary entry URL. Attribution: **Wiktionary contributors**.

Structured extraction: **Jake Anto, Wiktionary Structured (2026)**, derived from the English Wiktionary dump dated **2026-07-06** using Wiktextract.

- Dataset: https://huggingface.co/datasets/jake-anto/wiktionary
- Pinned revision: https://huggingface.co/datasets/jake-anto/wiktionary/tree/4952b37aa5e8259eccd4b06a60c45a4d316efcaa
- Extractor: https://github.com/tatuylonen/wiktextract
- Original content copyright information: https://en.wiktionary.org/wiki/Wiktionary:Copyrights

The Wiktionary-derived text and structured dictionary content are redistributed under **Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)**: https://creativecommons.org/licenses/by-sa/4.0/ . Attribution and share-alike obligations apply to reuse of that portion. This notice does not assign that license to unrelated application code, Tatoeba sentences, project-authored examples, or the separately sourced Oxford word list.

Changes: filtered to the application's Oxford word-list spellings; excluded quotation records and examples with external references, obsolete/archaic/dated/rare/form-of senses, and sentences failing the length, formatting or target-word checks; deduplicated and ranked the remaining examples; retained at most three per word. Sentence wording is preserved apart from trimming surrounding whitespace. No translations or example sentences were generated.

The Wiktionary portion contains 9,561 sentences for 3,960 distinct word-list spellings. These numbers describe this filtered snapshot, not all examples available on Wiktionary.

Tatoeba additions: 2,982 sentences for another 995 spellings, from the official English detailed export dated **2026-11-07**. The files are at https://downloads.tatoeba.org/exports/per_language/eng/ . Each sentence retains its Tatoeba ID, sentence-page URL and contributor username. The export is released under **CC BY 2.0 FR** (https://creativecommons.org/licenses/by/2.0/fr/); sentences also present in the same week's CC0 export are identified as **CC0 1.0** (https://creativecommons.org/publicdomain/zero/1.0/). No sentence text was rewritten and no Tatoeba audio was downloaded. Attribution guidance: https://en.wiki.tatoeba.org/articles/show/faq#how-to-give-proper-attribution . These are independent corpus sentences and have not been mapped to particular dictionary senses.

Project-authored additions: three sentences each for `analytics` and `film-maker`, generated with OpenAI assistance and checked for grammar, target spelling and usage. They are saved separately in `oxford-example-supplement.json` and labeled **WordForge 自编例句（AI 生成）** in each example's source. They are not Wiktionary or Tatoeba content; third-party source licenses above do not describe them. No Chinese translations were generated.

The completed bundle contains **12,549 sentences for all 4,957 distinct spellings**, with an empty missing list. Source URLs, SHA-256 hashes, source-specific counts and the supplemental file hash are embedded in the bundle and `docs/oxford-example-coverage.json`.
