# 词频与常用标签

查词后，英文单词下方显示「高频 / 常见 / 较少见 / 低频」，未收录显示「暂无词频数据」。点击标签查看 Zipf 数值、每百万词的估计出现次数、学习建议及来源。单词详情也显示同一信息。已有单词在编辑器「重新查词」后保存即可补入词频，不改变复习记录。

使用 wordfreq 英语 large 词表的真实语料估计，数据约截至 2021 年；不依赖 AI，不需要额外 Key 或查词时的第三方请求。按当前拼写查询，不合并词形、派生词或同形词的不同词义，不以组成词频率推算短语。词典没有独立释义时仍可返回词频；未收录不等于低频。专业领域、专有名词和新词需要结合用途判断。

| Zipf | 界面分级 |
| --- | --- |
| ≥ 5 | 高频 |
| ≥ 4 且 < 5 | 常见 |
| ≥ 3 且 < 4 | 较少见 |
| < 3，且有收录 | 低频 |
| 未收录 | 暂无词频数据 |

分级是本产品的学习参考规则。每百万词出现次数为 `10 ** (zipf - 3)`，不代表个人应该背诵的优先级。Oxford 核心词表尚未接入，现有 AI 词义学习优先级继续独立使用。

标签输入框下方提供可点选的常用标签，已选项高亮，再次点击取消。优先保留当前选择，并按当前账号词库的使用次数列出最多八个常用标签（每词计一次），再补充 `daily`、`work`、`game`、`backend`、`debugging`、`network`、`database`、`performance`、`reading`、`travel`。支持自定义标签及中英文逗号、分号，去重并统一英文大小写；最多十个，每个不超过三十个字符。达到十个后仍可取消已有选择。

词频保存在 `enrichment.frequency`，包含固定的数据集身份、Zipf 或 `null`、作者及许可署名。现有 JSONB / IndexedDB、云同步及 JSON 备份保留此字段，无需数据库迁移。导入及保存校验词频范围和来源；AI 补全不生成或修改词频。词频文件仅在服务端打包，浏览器只收到当前词的结果。

## 验证

- 134 项相关单元/集成测试通过，覆盖词频边界、未收录词及短语、真实词频样本、云端序列化、备份恢复和复习进度保留。
- 新增的 6 项桌面/手机浏览器测试通过，覆盖词频详情、保存后刷新、标签点选/取消、自定义标签复用及十个标签上限；另有 20 项现有查词和编辑布局测试通过。
- 类型检查、前端生产构建、Cloudflare Pages Functions 构建、本次改动的 ESLint 检查通过。全仓库 ESLint 会扫描工作区已有的 `.wrangler` 临时产物和 `public/flame-demo.js` 并报错；排除这两处后检查通过。

## 数据来源与复现

- 上游：Robyn Speer 的 [wordfreq v3.2](https://github.com/rspeer/wordfreq/tree/42233e6c36ce792031bcccfa17cdd0cec9af5fa7)，固定 commit `42233e6c36ce792031bcccfa17cdd0cec9af5fa7`。
- 输入：`wordfreq/data/large_en.msgpack.gz`，SHA-256 `dffae8066b78dce0a6667cf5f58e567054f902674667090a7ac8a8a44628b05c`。
- 转换：`scripts/build-word-frequency.py` 校验原始压缩文件，再按上游 cBpack 定义转换；去除本产品不支持的字符、数字和超过 100 字符的词，保留 309,464 个拼写。每一百份之一的 Zipf 精度保持不变，未重新归一化频率。
- 输出：`server/data/wordfreq-en.json` 按频率分桶，每桶用空格分隔单词。数组索引 `i` 对应 Zipf `(900 - i) / 100`。
- 派生数据仍按 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 提供；上游完整署名说明保存在 `server/data/wordfreq-NOTICE.md`，其中包括 Google Books、OpenSubtitles、SUBTLEX（Marc Brysbaert 等）等来源。SUBTLEX 是可自由获取的公开数据。

```sh
curl -L --fail https://raw.githubusercontent.com/rspeer/wordfreq/42233e6c36ce792031bcccfa17cdd0cec9af5fa7/wordfreq/data/large_en.msgpack.gz -o /tmp/wordforge-large-en.msgpack.gz
python3 scripts/build-word-frequency.py /tmp/wordforge-large-en.msgpack.gz
```

生成脚本仅需要 Python 标准库；运行服务不依赖 Python。词表随代码提供，日常构建不下载数据。升级数据集需同时更新固定版本、输入校验和、来源说明与边界/已知样本测试。
