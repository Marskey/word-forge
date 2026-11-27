# macOS 牛津词典本地提取

用户已确认获得授权后，从本机安装的两套词典中提取全部正文记录，保存为 `.local-data/macos-dictionaries/oxford.sqlite3`。原始系统文件保持不变，生成文件由 `.gitignore` 排除。数据库可独立读取，查询不依赖 Dictionary 应用、macOS 查询接口或外部网络。

| 来源 | 标识 | 版本 | 原始词条记录数 |
| --- | --- | --- | ---: |
| New Oxford American Dictionary | `com.apple.dictionary.NOAD` | 2.6 | 111,606 |
| 牛津英汉汉英词典 | `com.apple.dictionary.zh_CN-en.OCD` | 1.1 | 136,288 |
| 合计 | | | 247,894 |

数量是原始记录数，包含同形词、短语和不同语言方向，不代表独立拼写数量。当前 SQLite 约 697 MiB；完整版本、来源路径、文件 SHA-256、数量和导出时间见同目录 `oxford.manifest.json`，实际查询与数据检查见 `verification.json`。

已逐条复核全部 247,894 条 XML 的哈希，无不匹配。三条没有纯文本的记录是英文词典的图片附录（时间线、字母表、校对符号），原始 XML 仍完整保留。现有 Oxford 5000 词表的 4,957 个拼写中，4,944 个可按当前标题索引精确命中至少一本词典；其余 13 个的列表保存在验证报告，不能据此认定系统词典没有对应变形或交叉引用。

本次保存词条原始 XML、规范化纯文本、标题索引和来源元数据。图片、字体、录音等资源文件没有打包；纯文本不等于已拆分好的应用词义结构。本次只提取数据，没有修改现有网页查词来源。

## 分开的词典

两本词典另存为独立 SQLite 文件，位于 `.local-data/macos-dictionaries/`，原合并库 `oxford.sqlite3` 保留：

| 文件 | 词典 | 原始词条记录数 | 大小 |
| --- | --- | ---: | ---: |
| `new-oxford-american.sqlite3` | New Oxford American Dictionary | 111,606 | 368.8 MiB |
| `oxford-chinese.sqlite3` | 牛津英汉汉英词典 | 136,288 | 328.4 MiB |

每份均保留完整词条 XML、纯文本、索引和来源信息，并有对应的 `.manifest.json` 清单。逐条内容比对、XML 哈希、数据库完整性和查询检查结果保存在 `split-verification.json`。

### 中文词典音标调整

`oxford-chinese.sqlite3` 后续经过本地音标调整：移除标记为 `BrE` 的发音组，保留原有美式 IPA，并按共享的 `prlexid` 发音标识新增 NOAD 美式重拼音标。不同拼写或词性的读音不会仅凭词条顺序配对；没有 NOAD 对应项或存在冲突的记录保留原美式音标。中文释义、双语例句和检索索引保持不变。NOAD 重拼与 IPA 分别标注，不将 NOAD 标为 IPA。

完整的原始中文词典保存为 `.local-data/macos-dictionaries/oxford-chinese.before-noad-pronunciation.sqlite3`。因此上文原始 XML 的一致性记录描述的是初次提取及该备份，不代表调整后的 XML 仍与系统源逐字相同。调整后的 XML 哈希和纯文本同步更新，清单的 `databaseSha256` 更新为新文件哈希，原导出哈希另保存在 `originalExportDatabaseSha256`。

执行脚本（备份已经存在或已经应用过时会拒绝重复执行）：

```sh
python3 scripts/replace-oxford-chinese-pronunciation.py
```

变更来源及逐项匹配、未匹配报告保存在 `.local-data/macos-dictionaries/oxford-chinese.noad-pronunciation.json`，摘要写入数据库 `export_metadata.noad_pronunciation_override`。脚本在临时副本上完成全表对比与完整性检查后才替换目标文件；不改动系统词典、原合并库或 NOAD 数据库。没有改动网页现有查词接口。

本次核验全部 136,288 条记录，更新其中 46,390 条，移除 44,912 组英式发音，新增 43,068 组 NOAD 音标。2,595 组美式发音无对应 NOAD 标识，仅保留原音标。独立核验确认原有非英式音标的 132,062 个节点的属性与内容保持一致，且调整后没有残留 `dialect="BrE"` 节点。

查询时指定对应文件即可：

```sh
python3 scripts/query-macos-dictionary.py sunscreen --database .local-data/macos-dictionaries/new-oxford-american.sqlite3
python3 scripts/query-macos-dictionary.py 防晒霜 --database .local-data/macos-dictionaries/oxford-chinese.sqlite3
```

若需重新生成单独词典，使用下文的 `--source` 指定一本词典包，并用 `--output` 指定对应文件名。

## 重建

Python 3.9+，仅使用标准库，无需安装第三方包：

```sh
python3 scripts/extract-macos-dictionaries.py
```

自动优先查找新版系统的目录：

```text
/System/Library/AssetsV2/com_apple_MobileAsset_DictionaryServices_dictionary3macOS/
```

同时支持旧版 `dictionaryOSX` 资源目录及系统／用户 Dictionaries 目录。需要指定源文件或输出位置时可重复传入 `--source`：

```sh
python3 scripts/extract-macos-dictionaries.py --source '/path/to/New Oxford American Dictionary.dictionary' --source '/path/to/Simplified Chinese - English.dictionary' --output /path/to/oxford.sqlite3
```

脚本校验每个压缩块的大小、zlib 校验和、每条记录的字节长度及 UTF-8，完整读取头部声明的所有块。生成临时 SQLite 后执行完整性及外键检查，再替换输出；损坏或截断输入不会覆盖已有成功结果。每条 XML 另保存 SHA-256，同形词记录不会因同名而覆盖。

## 查询

```sh
python3 scripts/query-macos-dictionary.py sunscreen
python3 scripts/query-macos-dictionary.py sunscreen --dictionary com.apple.dictionary.zh_CN-en.OCD
python3 scripts/query-macos-dictionary.py 防晒霜
python3 scripts/query-macos-dictionary.py meditate --xml
```

输出 JSON，包含词条标题、原始词条 ID、词典名称、版权信息及纯文本；`--xml` 额外返回完整原始 XML。`--database` 可指定其他导出文件，`--limit` 限制返回数量。数据库以只读模式打开。

查询键采用 Unicode NFKC、大小写折叠、统一英文弯引号和空白；原词条不修改。新导出会合并 `d:title`、正文中的 `d:index` 和 `KeyText.data` 中的系统搜索记录，支持已收录的词形及子词条关键词。现有牛津英汉汉英库已补录；旧库可运行 `python3 scripts/supplement-macos-dictionary-index.py --database /path/to/dictionary.sqlite3`，保留已有正文修改并原子替换。仍不实现 Dictionary.app 的全部排序、前缀匹配和拼写纠错行为。解析与验证记录见 [macos-dictionary-search.md](macos-dictionary-search.md)。

## 表结构

- `dictionaries`：来源名称、版本、版权、安装路径、正文哈希、完整 Info.plist 与其 JSON 元数据。
- `entries`：每条原始 XML、纯文本、标题及规范化标题、原始 ID、记录序号、XML 哈希和源块位置。
- `aliases`：检索键到记录 ID 的映射，支持同一标题返回多个词条。
- `search_index`（schema 2）：系统原始关键词、关联词条、显示词头、标题、子词条 anchor、读音搜索字段、排序字段与标志。
- `export_metadata`：数据库内嵌的来源清单。

`aliases` 的主键以规范化检索词开头，查询直接走索引。原始 XML 是词典内部的文档内容，后续接入 WordForge 时仍需解析为词义、中文释义、例句等字段。

## 去除中文拼音

执行 `python3 scripts/remove-oxford-chinese-pinyin.py`，仅删除 XML 中带 `ty_pinyin` 类的中文拼音节点，同步更新 `plain_text`、XML 哈希和 manifest。英文 IPA、NOAD、中文释义及例句保持原文。修改前自动保存 `oxford-chinese.before-pinyin-removal.sqlite3`；重复运行不重复修改。随后执行 `npm run dictionary:export` 重新生成网页查词分片，再构建部署。
