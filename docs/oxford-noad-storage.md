# 牛津美式英语词典：Supabase Storage 接入设计

状态：设计和本机体积验证已完成，尚未上传文件或切换网页查词来源。

词典正文放入 Supabase Storage 的私有 bucket，网页按单词下载一个压缩数据块，并在浏览器缓存。个人收藏、卡片和复习记录继续使用现有 Supabase 数据库。两本原始 SQLite 留在本机作为完整备份，本方案只发布 New Oxford American Dictionary（NOAD）。

## 数据与实测

输入：`.local-data/macos-dictionaries/new-oxford-american.sqlite3`，版本 2.6，368.8 MiB。完整数据包含 111,606 条记录，按新查询规范归一化后有 108,004 个标题键；同形词、大小写不同的标题共用一个键，但保留各自记录。

对全量词条进行 JSON 封装和 gzip level 6 压缩，结果如下。每个记录保留原始 XML，不使用删减词条或只取 Oxford 5000 的方式缩小体积。

| 分块数 | 压缩正文总量 | 平均每块 | P95 每块 | 最大一块 |
| ---: | ---: | ---: | ---: | ---: |
| 256 | 30.27 MiB | 121.07 KiB | 135.98 KiB | 161.04 KiB |
| 1,024 | 31.33 MiB | 31.33 KiB | 39.00 KiB | 70.48 KiB |
| **4,096** | **34.27 MiB** | **8.57 KiB** | **12.46 KiB** | **39.79 KiB** |

选择 4,096 块，增加少量总容量，减少随机查词时的下载量。首次发布共约 4,098 个对象（数据块、版本清单、当前版本指针）。表中不包含清单、对象元数据、HTTP 开销，也不是线上速度测试；实测记录见 [oxford-noad-storage-benchmark.json](oxford-noad-storage-benchmark.json)。

全量 111,606 条 XML 均可解析。107,173 条含定义节点，54,158 条含例句节点，102,220 条在主词头下含美式 IPA。其他记录可能是交叉引用、短语或附录，需分别处理，不能把缺少定义节点的记录全部判定为坏数据。当前提取不包含录音、图片资源。

## Storage 文件格式

bucket：`wordforge-dictionaries`，私有。对象路径：

```text
noad/current.json
noad/<data-version>/manifest.json.gz
noad/<data-version>/shards/000.json.gz
noad/<data-version>/shards/001.json.gz
...
noad/<data-version>/shards/fff.json.gz
```

`current.json` 只含数据版本、清单压缩字节数和清单 SHA-256。版本号由 schema、打包规则、来源版本和输出内容的哈希共同确定；版本目录发布后保持不可变。

`manifest.json.gz` 解压后包含：

- `schemaVersion`、`dataVersion`、`dictionaryId`、词典版本、版权信息及源数据哈希。
- `normalization: nfkc-lower-apostrophe-space-v1`、`shardAlgorithm: sha256-prefix-3`。
- 总记录数、标题键数，以及每块的编号、记录数、压缩/解压字节数和压缩文件 SHA-256。

每个 `.json.gz` 文件使用 UTF-8 JSON、gzip 编码，解压后的结构示意如下；其中 `xml` 存放完整原始词条：

```json
{
  "schemaVersion": 1,
  "words": {
    "sunscreen": [
      {
        "id": "m_en_gbus1013310",
        "headword": "sunscreen",
        "xml": "<d:entry ...>...</d:entry>"
      }
    ]
  }
}
```

版权信息放在版本清单中，数据块不重复保存 SQLite 的纯文本副本、数据库索引或本机安装路径。保留 XML 的层次、词义 ID、词性、语域标签、例句、词形和交叉引用，网页只解析当前命中的记录。

所有压缩对象以 `Content-Type: application/gzip` 保存，不设置 `Content-Encoding: gzip`，由浏览器显式解压，避免平台自动解压与应用重复解压。`current.json` 使用 `application/json`。

## 如何定位一个单词

1. NFKC 归一化、转小写，把左右弯单引号换成 ASCII 单引号，去掉首尾空白并合并连续空白。
2. 对归一化键的 UTF-8 字节计算 SHA-256，取十六进制结果前三位，即对应的数据块编号。
3. 解压该块后，读取 `words[key]`，返回这个标题下的全部记录。

不需要先下载全量单词索引。打包端使用 `.lower()`，不能直接沿用旧提取脚本的 `.casefold()`；浏览器使用 `toLowerCase()`。本机已逐个核对全部标题，Python 与 JavaScript 生成的键没有差异。

第一版只承诺已导出标题的精确查询。现有 KeyText.index 尚未解码；不能假定输入任何词形都能命中。未命中的变形词继续走现有在线查询，明确的变形关系后续可加入同一格式的索引。

## 网页加载与缓存

发现页保留现有例句包加载方式：进入页面时读取词表和例句，准备完成后上下滑只切换内存中的内容，不下载词典块。牛津 Storage 只在点击例句中的单词查词时参与；不把它加入每次滑动必须等待的流程，也不在进入发现页时下载全部 34.27 MiB 词典。首次例句包加载与查词文件加载分别显示状态。若后续需要改用牛津例句，先离线生成适合发现页的例句包，继续沿用相同滑动路径。

```mermaid
flowchart TD
    A[点击例句中的单词] --> B[检查当前账号和牛津本地缓存]
    B -->|命中| F[解析当前词条并显示释义]
    B -->|未命中| C[计算数据块编号]
    C --> D[从 Supabase Storage 下载对应块]
    D --> E[校验、解压并写入本地缓存]
    E --> F
    D -->|故障或词条不存在| G[现有在线查词]
    F --> H[收藏时复用已取得的查询结果]
```

账号登录后后台预取版本指针和清单，不阻塞发现页例句显示。真正查词时才下载数据块：冷启动最多先取指针、清单、一个数据块；清单已准备好时只取一个块。

- 使用 Supabase SDK 的 `storage.from(...).download(path)`，携带当前账号 JWT 读取私有文件。直接从 Storage 到网页，不再经过 Cloudflare 转发整个文件。
- 新建独立 IndexedDB `wordforge-noad-v1`。缓存键包含 Supabase 项目、账号 ID、数据版本和块编号，保存已校验的压缩字节。默认预算 64 MiB，超限按最近使用时间淘汰，不挤占现有 200 MiB 的录音缓存。
- 内存最多保留 8 个已解压块；同一块并发查询共用一次下载。一次调用取消不应中断仍有其他调用者等待的共享请求；无人等待时才取消下载。切换账号中止旧请求，并丢弃迟到结果。
- 对下载量、解压后大小和 JSON 结构设置上限，校验 SHA-256 后才能缓存。当前实测最大的解压块约 526 KiB；设计构建上限为压缩 1 MiB、解压 2 MiB，网页流式读取并执行同样限制。
- IndexedDB 不可用或空间不足时仍可在内存中查词；离线命中已缓存块时可读取。整个网页目前没有完整 PWA 离线能力，不能据此保证离线打开应用。
- 缺失词条与文件故障分开处理：本地确认无此标题才标记为未收录；401/403 按登录或权限问题处理，不能伪装成词典未收录；其他暂时故障可走原在线查询并允许重试。

版本指针最多每小时检查一次，显式重试或收到更新时可以提前刷新。新清单验证成功后才切换；下载失败不清理当前可用缓存。旧版本缓存按预算清理。

## 接入现有查词、收藏和发音

统一从 `src/adapters/dictionary.ts` 接入 `OxfordStorageDictionaryProvider`，优先用牛津结果，未配置或未命中时使用现有 `OnlineDictionaryProvider`。新增 `src/adapters/oxford-storage.ts` 负责文件读取和缓存，`src/domain/oxford-noad.ts` 负责协议校验、定位和 XML 到 `LookupResult` 的映射。

映射必须按词义边界提取：定义和例句使用最近所属词义，词性使用对应词性分组；短语、派生词不冒充主词条的普通义项。保留原始 ID，并使用明确的 Oxford 来源信息。交叉引用返回候选词或可点击词头；图片附录不能生成虚假释义。XML 使用 `DOMParser` 解析，界面通过 Vue 文本绑定显示，不直接使用 `v-html`，也不加载原 XML 的脚本、样式或本机资源链接。

查词先返回可用的牛津英文释义和同词义例句，不等待 MW、Wiktionary、Tatoeba 或 AI。牛津词典没有中文翻译时，沿用编辑器的中文补全和待补全收藏流程；翻译失败不丢弃已经取得的英文结果。

牛津 IPA 作为带 Oxford 来源的音标字段展示，补充现有 `phoneticLabel` 的来源识别，不能标成 Wiktionary、MW 或手动音标。当前没有牛津配套录音，所以不生成录音地址，也不把其他来源录音假称为牛津配套录音。用户需要真人发音时再查询所选 MW / Wiktionary 来源并应用其配套音标与录音；已有系统语音策略继续可用。需要调整当前自动发音查询触发条件，保证它不阻塞牛津结果显示或收藏。

保留当前 `LookupSnapshot` 传递流程：查词弹窗到收藏编辑器直接传入已取得结果，编辑器不重新下载文件或再做相同在线查词。正文查词、中文补全、真人发音分别管理加载状态和取消，任何迟到结果都不能覆盖用户修改。

## 访问控制与发布

沿用当前管理员创建账号、登录后使用学习功能的模式。私有 bucket 对 `authenticated` 用户开放 `noad/` 路径的只读权限；网页没有写入、删除、列举整个 bucket 的必要。私有文件的 JWT 下载和 RLS 行为见 [Supabase 私有 bucket 文档](https://supabase.com/docs/guides/storage/buckets/fundamentals)。

实施时增加 bucket 和读取策略；如下为策略草案，尚未在数据库执行：

```sql
create policy "Authenticated users read NOAD files"
on storage.objects for select to authenticated
using (
  bucket_id = 'wordforge-dictionaries'
  and name like 'noad/%'
);
```

上传由管理员脚本或 Dashboard 完成。管理密钥仅用于发布端，网页只使用现有 publishable key 和用户会话。所有用户共用一套版本目录，个人收藏内容继续由原有 RLS 隔离。

发布顺序：本机打包并完整校验 → 上传新的不可变版本目录 → 用普通登录账号验证清单与若干词条 → 最后更新 `current.json`。更新指针前保留旧版本可用，回滚只需把指针切回已验证的旧版本。建议 Storage 至少保留当前和上一个完整版本。

版本化数据块使用长缓存，当前版本指针使用短缓存。私有文件的 CDN 缓存按用户鉴权，不能按公共文件的跨用户命中率估算，详见 [Storage CDN](https://supabase.com/docs/guides/storage/cdn/fundamentals)。应用自己的 IndexedDB 缓存用于稳定减少重复下载。

## 配额和验收

- 正文约 34.27 MiB，清单和 Storage 自动产生的对象元数据另计；云端保留两个正文版本约 68.55 MiB。词典正文占 File Storage，Storage 的对象元数据仍会产生少量数据库开销。是否有足够余量还要结合项目已有文件用量。
- 最大压缩块约 39.79 KiB，低于免费版 50 MB 的单文件上限，见 [Storage 文件限制](https://supabase.com/docs/guides/storage/uploads/file-limits)。
- 按平均块大小估算，1,000 次没有本地命中的块下载约 8.37 MiB，另外计算清单、HTTP 和重试；这是流量估算，不是响应时间保证。Storage 下载会占用出站流量，不能因为 API 请求不限量就认为下载流量不限量，见 [Storage 出站流量](https://supabase.com/docs/guides/storage/serving/bandwidth)。
- 打包验收逐条验证 111,606 条记录的 ID、标题和原始 XML，与源 SQLite 完全对应，同形词不丢失；验证全部块的键定位、哈希、字节数、解压限制和版本一致性。当前已完成体积测量、XML 可解析性和跨语言归一化检查，正式打包器的全量往返校验在实施阶段完成。
- 网页验收覆盖：冷查词按块下载、重复查询无额外文件请求、同形词与多义词、变形未命中回退、查词后收藏零重复查词、离线缓存、损坏文件、存储配额、超时取消、账号切换、版本切换失败保留旧数据。
- 使用现有发现单词和编辑器入口进行桌面与手机视口检查，实测首次和缓存命中耗时，再决定是否需要进一步预取。性能结论以目标设备和实际 Supabase 区域测试为准。

实施范围是打包工具、Storage bucket/读取策略、网页 provider 与缓存、词条映射和相关验证；本设计不要求新增 D1 或词典正文数据库表。
