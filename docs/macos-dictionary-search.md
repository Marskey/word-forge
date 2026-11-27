# macOS 词典词形查询调查

2026-11-16，本机安装的 New Oxford American Dictionary 2.6 和牛津英汉汉英词典 1.1。

## 已确认的原因

系统词典的关键词索引已经保存 `devastated → devastate`，原网页导出遗漏了这部分搜索数据。此例不需要在查询时猜测如何去除 `-ed`。该缺口现已补齐。

原 `scripts/extract-macos-dictionaries.py` 只读取 `Body.data`，用 `d:title` 与正文中保留的 `d:index` 建立 SQLite `aliases`。`scripts/export-oxford-quick-lookup.py` 再把这些 aliases 导出为网页分片。原导出未读取系统独立的 `KeyText.index` / `KeyText.data`，导致有 `devastate` 正文却没有 `devastated` 查询入口。

## 直接查询系统服务

使用 Python ctypes 加载 CoreFoundation 和 DictionaryServices，通过词典包 URL 调用 `DCSDictionaryCreate`，再调用 `DCSCopyRecordsForSearchString`。没有启动或控制 Dictionary.app，也没有修改系统词典。

两套词典均返回以下结果：

| 输入 | 返回的 headword |
| --- | --- |
| devastated | devastate |
| works | work |
| studies | study |
| hoped | hope |
| hopping | hop（NOAD 另有独立 hopping 词条） |
| singing | sing、singing |

`DCSCopyTextDefinition` 也可以用 `devastated` 返回 `devastate` 的正文。这说明匹配能力在词典查询服务／数据层，并非仅由 Dictionary.app 界面实现。

注意：上述创建指定词典和查询记录的函数是私有接口，只用于本机调查；网页无法直接调用。此环境自动枚举只返回 Wikipedia，因此调查使用已确认存在的词典包 URL。

## 二进制索引中的证据

两套词典的 `Contents/Info.plist` 均声明：

- `DCSKeywordIndex` 使用 `KeyText.index` 与 `com.apple.TrieAccessMethod`。
- 辅助数据为 `KeyText.data`，`HeapDataCompressionType = 3`。
- 记录字段含关键词 `DCSKeyword`、显示词头 `DCSHeadword`、词条标题、anchor，以及指向正文的 `DCSExternalBodyID`。

针对这两份文件，读取 `KeyText.data` 的 0x44 处得到 8192 字节页大小，数据页从 0x48 开始。每页开头是压缩长度和解压后长度，随后是 zlib 数据。逐页解压并校验长度后，可在 UTF-16LE 字段中找到：

| 映射 | 牛津英汉汉英页号 | NOAD 页号 |
| --- | --- | --- |
| devastated → devastate | 233 | 115 |
| works → work | 831 | 488 |
| studies → study | 753 | 423 |
| hoped → hope | 371 | 206 |
| hopping → hop | 371 | 206 |

页号从 0 开始。共成功解压牛津英汉汉英 1,098 页、NOAD 494 页。实现阶段已按组、记录和字段边界完整解析，分别验证 491,797 和 299,607 条记录，所有正文 ID 均可关联。解析器不依赖相邻字符串搜索。

## 导出实现

`scripts/macos_dictionary_index.py` 负责有边界校验的索引解码。`scripts/extract-macos-dictionaries.py` 新导出时自动导入；`scripts/supplement-macos-dictionary-index.py` 为现有数据库补录并保留全部正文修改。关键词通过正文 ID 关联现有词条，再生成原有格式的 aliases 分片。网页现在可以直接命中 `devastated`，请求结构与普通精确查询相同。

SQLite 新增 `search_index` 表保存原始关键词、显示词头、标题、anchor、读音搜索字段、排序字段和标志；`aliases` 合并关键词到词条的关系。没有按显示词头合并同形异义词。网页保持既有协议，子词条查询展示完整父词条，anchor 在本地库保留。

本次已补录牛津英汉汉英库：新增 363,761 条 aliases 关系，网页唯一索引键由 133,599 增至 437,126。分片总大小由 31,092,519 增至 38,690,656 字节（增加 7.25 MiB），版本为 `9bab80172fc520403459`。全部 136,288 条 entries 行逐条哈希校验一致，2,725 个 anchor 均能在对应正文找到目标。NOAD 解码与正文 ID 校验通过，本次网页使用的库仍是牛津英汉汉英库。

测试覆盖多记录组、同形异义词、Unicode、anchor 保留、重复补录、已修改 XML 保留、损坏索引／正文版本不匹配时不替换已有数据库；浏览器检查包括 `devastated`、`works`、`hopping`、`went`，并断言只请求原查询词的一个 aliases 分片。

系统还支持前缀、通配符等索引匹配；本次确认的是上述词形映射，未证明导出关键词就能完整复刻 Dictionary.app 的排序、纠错和所有查询行为。

## 参考

- [Apple Dictionary Services](https://developer.apple.com/documentation/coreservices/dictionary_services)
- [Apple DCSCopyTextDefinition](https://developer.apple.com/documentation/coreservices/1446842-dcscopytextdefinition)
- [Dictionary Services 私有接口介绍](https://nshipster.com/dictionary-services/)
- [Dictionary Development Kit 构建脚本](https://github.com/SebastianSzturo/Dictionary-Development-Kit/blob/master/bin/build_dict.sh)：正文和关键词索引分别生成。
