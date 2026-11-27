# Oxford 5000 滑动选词

通过导航“发现单词”进入 `/discover`。首次进入时从本站并行读取完整词表和精简例句包，校验成功后在当前应用会话内保留数据；从其他页面返回时直接复用，按当前账号和设置重新选词，不重复读取和校验。刷新网页后重新加载，浏览器可以复用静态文件缓存。滑动、滚轮和键盘切换均直接读取内存，不逐词请求词典；这不代表整个应用已支持离线使用。文件失败或版本不一致时可“重新读取”，清除内存缓存并绕过旧 HTTP 缓存重试。例句校验复用 Unicode 边界规则，仍逐条检查完整目标词、明确变形和来源归属。

每轮随机打乱当前范围内有例句的词，每个拼写出现一次。上滑或向下滚动切换下一个，下滑返回上一个；桌面还支持上下方向键、Page Up / Page Down。卡片采用堆叠抽卡效果：底部最多露出两层纸卡边缘，切换时当前卡片随方向轻微倾斜飞出主内容区域和视口，离场后段淡去，下一张从后方放大补位。离场卡片采用固定定位，不受卡片容器裁切，也不撑大页面滚动范围；范围内仅剩一个词时不显示底层纸卡。减少动态效果的系统设置会关闭滑动动画。一轮结束后重新打乱，避免立即重复最后一个词。从句中的单词上开始滑动不会同时触发查词。页面没有底部收藏按钮、翻页按钮、滑动提示、进度计数或卡片下方的 Oxford 词表说明与拼写数量。

等级筛选、“只看未收藏”和“重新抽取”放在“数据与设置 → 发现单词”（`/settings#discover-settings`），按账号保存在当前浏览器。范围为空时可进入设置调整。

触屏或鼠标按住卡片上下拖动时，整张卡片实时跟随手指或指针移动并轻微倾斜。松开时纵向距离达到 60 像素才切换，离场动画从松手位置继续；短距离拖动、拖回原位或手势取消时回弹。第一张向下拖动和仅剩一张时有阻力，松手后仍停留当前卡片。从句中单词开始拖动不会误开查词；轻点单词仍可查询。

每张卡片显示英文例句，目标词加粗、加下划线。优先使用用户已保存的合适例句，其次使用例句包中排序最前的一条。仅识别完整目标词和词典明确提供的屈折变形；不猜测派生词，不匹配其他词的子串。没有已保存例句的词暂不进入发现流，不在浏览时临时联网补句。

左右滑动翻转整张卡片，背景、边框、顶部操作和内容共同绕纵轴旋转，在英文原句和中文译文之间切换；桌面支持触控板横向滚动、左右方向键，也可点击“AI 翻译／查看原文”。首次翻到背面才通过现有 DeepSeek 接口翻译完整例句，沿用登录和 AI 邮箱名单校验；翻译期间显示加载状态，失败可重试。切换单词后恢复英文面并取消旧请求，迟到的结果不会覆盖新卡片。减少动态效果的系统设置会关闭翻转动画。

译文只缓存在浏览器 IndexedDB，按项目、账号、完整原句和翻译版本区分，最多保留最近 1000 条；刷新后可直接读取缓存，无需重新调用 AI。服务端不缓存此任务，译文也不写入私人词库或复习记录。浏览器禁止存储或空间不足时仍可查看本次成功译文，但下次需要重新请求。清除网站数据会清除译文缓存。

点击句中任意英文单词打开只读查词弹窗，按需读取本站的 Oxford Chinese 静态词典分片，不调用外部词典、读音或 DeepSeek API。数据由本机 `oxford-chinese.sqlite3` 导出，保留词义、词性、原例句和当前 IPA／NOAD 标注；所有内容按纯文本显示。已收藏词直接显示保存内容。短语目标的各组成词查询完整短语。弹窗发音固定使用系统 `en-US` 合成语音，不受“仅真人录音”设置影响，不下载录音；词典音标不是系统语音的配套标注。弹窗内部滚动不切换背景卡片。

本地查询优先匹配原词和系统词典搜索别名。索引包含 `devastated → devastate`、`works → work`、`studies → study` 等映射，也保留 `went → go / went`、`hopping → hop` 的多个词条；这些查询直接读取点击词的一个索引分片，不再依赖词尾候选。仅在索引未命中时，仍保留 `-s`、`-es`、`-ies` 的规则回查。弹窗保留点击的词作为标题，并在释义上方显示实际词头；发音和收藏仍针对点击的词。子词条关键词显示对应的完整父词条，原始 anchor 保存在 SQLite 中。不会自动调用在线词典。

点击“收藏”后才打开编辑器并调用现有在线词典，按照设置获取配套读音，再按现有规则调用 DeepSeek 补全缺失内容。本地预览不作为在线查词结果传入编辑器，避免误跳过在线补全。本地未收录、加载失败或仍在查询时也可收藏，继续在线查询；不会在预览失败时自动请求外部服务。确认“添加到词库”后才创建词条及三张复习卡，关闭弹窗或编辑器不保存。收藏句中其他词时保留当前例句。浏览和查词不创建复习事件。

本地词典源文件在 `.local-data/macos-dictionaries/oxford-chinese.sqlite3`，不进入网页包。运行 `npm run dictionary:export` 生成 `public/data/oxford-chinese/`，随后正常构建即可在 Vite 和 Cloudflare Pages 使用，无需 Node SQLite 服务。当前包含 136,288 个词条、437,126 个索引键，约 36.90 MiB；补齐系统索引新增约 7.25 MiB。别名和词条各分成 256 片，查一个词只加载索引和匹配词条分片，不下载全库；浏览器内最多保留 33 个文件，另沿用 HTTP 缓存。未下载的分片仍需访问本站，不代表完整离线可用。

旧 SQLite 导出补齐系统索引后再重建网页分片：

```sh
python3 scripts/supplement-macos-dictionary-index.py
npm run dictionary:export
```

补录按已保存的源词典路径读取 `KeyText.data`，校验正文哈希和所有正文 ID，并在临时数据库成功完成后替换。已有音标调整、去拼音等正文修改保留；损坏索引或源词典版本不匹配时拒绝发布。新运行 `scripts/extract-macos-dictionaries.py` 会自动包含受支持的系统搜索索引。

分片版本由内容生成，manifest 最后发布，避免更新中混合不同版本。重新导出不会自动删除旧版本，已打开的页面可继续使用对应分片；部署时应携带 manifest 和对应版本目录。词典原始版权信息保存在 manifest 中。

右上角“忽略此词”针对当前加粗的目标词，保存成功后移除该词。忽略记录按账号保存在当前浏览器，多标签页同步；后退、重新抽取、筛选和刷新均继续排除。不删除已收藏词、复习卡片或历史，写入失败时保留当前卡片并提示重试。

## 词表

来源：[Oxford 官方 Oxford 3000 and 5000 页面](https://www.oxfordlearnersdictionaries.co.uk/wordlists/oxford3000-5000)。English 版本包括 Oxford 3000 的基础词与扩展词，当前快照按词性有 5,975 条，合并为 4,957 个独立拼写，不补造内容凑足 5,000。

`public/data/oxford-5000.json` 保存拼写、词性、CEFR、Oxford 3000 标记、来源链接、获取时间及原始 HTML SHA-256。词尾 ™ / ® 从搜索拼写中剔除，保留原始词典链接。说明见 `public/data/oxford-5000-NOTICE.md`。

## 例句

`public/data/oxford-5000-examples.json` 保存 12,549 条例句，覆盖全部 4,957 个词，每词保留 1–3 条。`docs/oxford-example-coverage.json` 记录版本、源文件 SHA-256、来源分批补充情况、数量和缺失列表（目前为空）。例句包与词表通过 `oxfordSourceSha256` 绑定，前端校验目标词、来源、许可、数量、重复项及覆盖／缺失分区。

本次使用 [Jake Anto 的 Wiktionary Structured](https://huggingface.co/datasets/jake-anto/wiktionary/tree/4952b37aa5e8259eccd4b06a60c45a4d316efcaa)，从 2026-07-06 英文 Wiktionary 快照经 Wiktextract 提取。下载英文 entries、senses、examples、forms 四张表后，仅提取 Oxford 词表相关数据。源文件均已与数据仓库提供的 SHA-256 校验一致；完整词典和临时工具不进入项目。

筛选保留 `type=example` 且没有外部引文 `ref` 的普通用法例句，排除 quotation、过时／古旧／罕见词义、词形跳转义、过短或过长、截断或含残留标记、不含目标词或明确变形的句子。优先匹配 Oxford 词性与较前词义，再按完整拼写和适中长度排序。筛选不等于人工审校，不保证所有句子都适合所有学习等级。

Wiktionary 部分包含 9,561 条例句、3,960 个词，保留原文、词性、对应英文释义、用于高亮的明确变形及 CC BY-SA 4.0 许可。发现卡片不显示来源文字；原始词条链接、贡献者和结构化数据作者归属保留在例句数据及 NOTICE 文件中。

原来缺失的 997 个词中，995 个从 [Tatoeba 官方英文周快照](https://downloads.tatoeba.org/exports/per_language/eng/)补充了 2,982 条原句。使用 2026-11-07 的 detailed 导出，保留句子 ID、作者及原句，结合当周 CC0 索引逐句保留 CC BY 2.0 FR／CC0 1.0 许可。Tatoeba 的周导出排除标记为不可靠的句子；导入器另行检查句长、格式、完整目标词，排除无作者句并去重。语料句不与某个词典释义强行关联，词性及释义字段保持为空。

最后的 `analytics` 和 `film-maker` 各补写三条项目例句，保存在 `public/data/oxford-example-supplement.json`，明确标注“WordForge 自编例句（AI 生成）”，不冒充词典或 Tatoeba 内容。它们使用完整目标拼写，无推测词形。这两词之外的例句均来自上述公开数据。

不附造中文译文、不批量下载录音。各来源的归属和适用许可见 `public/data/oxford-5000-examples-NOTICE.md`。这部分是独立发现数据，不批量加入私人词库，也没有批量下载 Oxford 释义、例句或录音。

## 重建数据

更新 Oxford 词表：

```sh
curl -L --fail https://www.oxfordlearnersdictionaries.co.uk/wordlists/oxford3000-5000 -o /tmp/oxford.html
python3 scripts/import-oxford5000.py /tmp/oxford.html
```

重建当前例句快照（Python 3.9+；DuckDB 只安装到临时虚拟环境）：

```sh
mkdir -p /tmp/wordforge-wiktionary
example_revision=4952b37aa5e8259eccd4b06a60c45a4d316efcaa
for table in entries senses examples forms; do
  curl -L --fail --retry 3 "https://huggingface.co/datasets/jake-anto/wiktionary/resolve/$example_revision/$table/part=en/data_0.parquet" -o "/tmp/wordforge-wiktionary/$table.parquet"
done
python3 -m venv /tmp/wordforge-wiktionary-tools
/tmp/wordforge-wiktionary-tools/bin/python -m pip install duckdb==1.4.5
/tmp/wordforge-wiktionary-tools/bin/python scripts/extract-wiktionary-tables.py --entries /tmp/wordforge-wiktionary/entries.parquet --senses /tmp/wordforge-wiktionary/senses.parquet --examples /tmp/wordforge-wiktionary/examples.parquet --forms /tmp/wordforge-wiktionary/forms.parquet --revision "$example_revision" --dump-date 2026-07-06 --output /tmp/wordforge-wiktionary/oxford.jsonl
python3 scripts/import-oxford-examples.py /tmp/wordforge-wiktionary/oxford.jsonl --source-manifest /tmp/wordforge-wiktionary/oxford.source.json
```

导入器也可直接使用 [Kaikki 原始 JSONL 下载](https://kaikki.org/dictionary/rawdata.html)，此路径只需 Python 标准库；按行解压和筛选，不将整个 dump 读入内存：

```sh
python3 scripts/import-oxford-examples.py /path/to/raw-wiktextract-data.jsonl.gz --dump-date YYYY-MM-DD
```

输入 JSON／gzip 损坏或完全没有合适例句时拒绝覆盖现有例句包。更新完成后运行 `npm test -- tests/oxford-examples.test.ts` 和发现页端到端测试核对覆盖及交互。

补充缺失项（Tatoeba 两个文件必须来自同一周，日期可从文件目录核对；SHA-256 随覆盖报告保存）：

```sh
curl -L --fail --retry 3 https://downloads.tatoeba.org/exports/per_language/eng/eng_sentences_detailed.tsv.bz2 -o /tmp/wordforge-tatoeba-english.tsv.bz2
curl -L --fail --retry 3 https://downloads.tatoeba.org/exports/per_language/eng/eng_sentences_CC0.tsv.bz2 -o /tmp/wordforge-tatoeba-english-CC0.tsv.bz2
python3 scripts/fill-oxford-examples.py /tmp/wordforge-tatoeba-english.tsv.bz2 --cc0 /tmp/wordforge-tatoeba-english-CC0.tsv.bz2 --snapshot-date 2026-11-07
python3 scripts/fill-oxford-examples.py --authored public/data/oxford-example-supplement.json
```

补充脚本只填缺失词，保留原有词典例句；重复执行不会覆盖已有内容或重复添加。损坏／截断输入在覆盖前失败，自编文件中的目标词或 AI 来源标注不正确时也拒绝导入。

单词详情、复习揭示答案区和已收藏词形参考中的英文释义与例句都支持逐词点击查询；查词弹窗里的释义、交叉引用和例句也可以继续点词查询。拼写提示先遮住目标答案，再为其余英文单词提供查询。原文、空格与标点保持原样，按钮支持键盘操作。查询沿用本地词典和系统语音，点击收藏后才进入在线补全；查看或关闭弹窗不创建复习事件，不更换当前复习卡。页面切换或退出账号时自动关闭查词弹窗。
