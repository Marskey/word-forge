# NOAD 中文补充

按用户要求，由对话中的助手直接读取英文并翻译，不调用 DeepSeek 或其他翻译 API。`definition_zh` 保存“完整中文释义；简明中文释义”，用中文分号 `；` 分隔；`context_zh` 只保存例句的中文翻译，多条例句按原顺序用 ` | ` 分隔。中文为助手翻译，不是牛津官方中文释义。

原始 `.local-data/macos-dictionaries/new-oxford-american.sqlite3` 保持字节不变。先完整复制原库，再在同目录的 `new-oxford-american.zh.sqlite3` 副本中添加中文。因此副本是可独立使用的完整词库，包含全部原始表、索引、XML、英文释义、音标、例句和来源信息，不需要读取另一个词库文件。原始文件的 SHA-256 保存在副本的 `metadata.source_sha256` 中，仅用于校验来源。

副本中保留原来的 `dictionaries`、`entries`、`aliases`、`export_metadata` 表，并新增中文义项表 `senses` 和翻译元数据表 `metadata`。`senses.entry_id` 对应同一个文件内的 `entries.id`，音标仍保存在 `entries.xml` 的原始节点中。

`senses` 表保留 `source_entry_id`、最近所属义项的 `sense_id` 和每条定义唯一的 `sense_key`。同形词、子义项、短语分别记录，短语另存 `phrase`，不与主词条混合。`definition_en` 为对应定义节点的文字，`context_en` 为该义项的上下文。没有定义节点的交叉引用或附录不生成虚构释义。

全量提取：111,606 条原始记录中，107,173 条包含定义，共 197,761 个定义节点。提取到待翻译表并不表示完成翻译；未翻译的中文字段为 `NULL`。`context_zh` 为空可能表示原义项没有例句，也可能表示例句尚待翻译。

当前完成 4 批、680 个义项，涵盖 123 条原始记录、114 个归一化标题。这些记录内提取到的全部义项均已补充。优先处理 Oxford 5000 词表的前 115 个项目（`a` 到 `aftermath`），其中 `according to` 没有独立定义记录。本轮未完成全量，还剩 197,081 个义项。下一项目从 `afternoon` 接续。

当前中文字段版本为 3。已有 680 个释义与简明释义已合并，旧的两个中文释义字段已移除。另完成 67 个义项的例句译文，范围是最近一批有例句的义项及 `account` 的结清欠款、用户账户义项；更早批次的例句仍待补充。

每批原文和翻译保存在 `.local-data/macos-dictionaries/zh-batches/`：`000N-source.json` 是冻结的原文清单，`000N-translations.tsv` 保存序号、合并释义及例句译文（可为空），`000N.json` 是可重复导入的记录。4 批 JSON/TSV 已同步迁移，`0005-context.json` 保存本轮例句译文。导入按唯一义项键及原文精确校验，整批事务提交；重复导入相同内容不增加记录，拒绝覆盖不同的现有翻译。

检查进度和完整性（`verify` 需原库作为对照，逐表核对原始结构及全部字段值，并校验原库 SHA-256；日常查词和继续导入不依赖原库）：

```sh
python3 scripts/supplement-noad-chinese.py status
python3 scripts/supplement-noad-chinese.py verify
```

查看一个词的全部已提取义项，含英文、中文和未完成项：

```sh
python3 scripts/supplement-noad-chinese.py lookup --word account
```

原有查询脚本也可直接读取完整副本中的原始词条：

```sh
python3 scripts/query-macos-dictionary.py apple --database .local-data/macos-dictionaries/new-oxford-american.zh.sqlite3 --xml
```

英文和中文可在同一个数据库内查询，无需 `ATTACH` 外部词库：

```sql
SELECT e.headword, e.xml, s.definition_en, s.definition_zh, s.context_zh
FROM entries AS e
LEFT JOIN senses AS s ON s.entry_id = e.id
WHERE e.normalized_headword = 'ability'
ORDER BY e.id, s.sense_index;
```

导出未完成义项供后续对话读取、翻译，再导入中文：

```sh
python3 scripts/supplement-noad-chinese.py export --word advertise --limit 100 --batch /tmp/noad-pending.json
python3 scripts/supplement-noad-chinese.py import --batch /tmp/noad-translated.json
```

下次先从头补齐旧义项的例句，不必重译已有中文释义：

```sh
python3 scripts/supplement-noad-chinese.py export --missing-context --limit 50 --batch .local-data/macos-dictionaries/zh-batches/pending-context.json
```

把同目录生成的 `pending-context.prompt.md` 交给 AI，它包含翻译要求、导入命令和下一批导出命令。当前已生成第一批 50 条及指令文件。导出按 `entry_id,sense_index` 从头扫描，只选取已有中文释义、缺少例句译文且原文确有例句的记录；无例句的记录自动跳过。每次导入后再次运行，已补全的记录会被跳过，直到导出空数组。

所有 `export` 记录都附带临时字段 `examples_en`，按原 XML 的义项边界提取例句供 AI 翻译，不增加数据库列。`--missing-context` 不修改词库或重置进度，原来的 `export` 继续导出未完成的释义。设置 `--batch` 时，会同时生成对应 `.prompt.md` 文件。

导入记录须携带导出时的 `sense_key` 和精确的 `definition_en`，并填入 `definition_zh`、`context_zh`（无译文时为 `null`）。补充例句时还须携带精确的 `context_en`；允许给已有释义补充缺失的例句译文。脚本只提取、校验和存储，不会自动生成译文，也不会在对话结束后继续翻译。数据尚未接入网页查词或 Storage 打包流程。

`prepare` 使用 SQLite 备份接口完整复制原库后再提取义项；旧的独立补充库已迁移为完整副本，610 个译文全部保留。构建和迁移先写临时文件，通过原始表全量比较及完整性检查后才替换目标文件。

验证：12 项 Python 测试覆盖义项隔离、嵌套短语标题、原库字节保留、重复导入、禁止覆盖、增补例句及英文上下文校验、无效批次回滚、全部原始表和二进制数据保留、副本脱离原库后独立读取、旧补充库迁移、原始内容被修改时校验失败，以及构建失败不发布残缺文件。实际迁移逐条确认 197,761 个记录的其他字段不变，680 个释义正确合并；实际词库通过逐表数据及结构比较、SQLite 完整性检查和原始词库 SHA-256 校验。
