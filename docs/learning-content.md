# 英文解释与例句

添加/编辑页面直接展示英文解释和英文例句，正常保存要求两项非空，不再折叠为选填。仍只需输入英文单词，服务自动补全，供用户核对。详情页也优先展示英语学习内容。

没有 Key、例句缺失或网络失败时，提供重试、手动填写及明确的“先收藏，稍后补全”入口。待补全状态由实际缺失字段计算，在词库/详情可见；不会迁移或重置已有单词和 FSRS 历史。旧词需编辑并重新查词，配置变化不会自动覆盖个人内容。

## 来源与优先级

| 来源 | 提供内容 | 配置与限制 |
| --- | --- | --- |
| [MW Learners](https://dictionaryapi.com/products/api-learners-dictionary) | 学习者英文解释、同词义用法例句；官方介绍近 10 万词/短语、超过 16 万用例 | 优先使用独立 `MERRIAM_WEBSTER_LEARNERS_API_KEY`；免费非商业配额受账户条款限制 |
| [MW Collegiate](https://dictionaryapi.com/products/api-collegiate-dictionary) | 较全面的英文解释、部分词义附例句 | 没有独立 Learners Key 时使用已配置的主产品/Key；当前用户的 Collegiate Key 已实测成功 |
| [Wiktionary / Kaikki](https://kaikki.org/dictionary/English/) | 免 Key 英文解释、同词义的编写用例、中文和读音 | 无 MW 配置或查询失败/无词条时回退；不复制具有独立版权的书籍引文 |
| [Tatoeba](https://api.tatoeba.org/) | 免 Key 英文语料句及可用中文译文 | 只补缺失例句；注明“独立语料例句，未按本词义匹配”，有些词无合适短句 |

主配置也支持 `learners` 和 `sd3`（Intermediate），必须使用各自产品的 Key。不会拿 Collegiate Key 请求 Learners，也不会自动轮询其他产品。独立 Learners 失败时回退开放词典，不偷偷改用另一枚 Key。

MW 从 `def[].sseq` 的 sense 中同时提取 `dt` 英文解释和 `vis[].t` 例句，支持分支/分义结构。保留前几个词义，优先展示有配套例句的词义；缺例句的词义不借用另一词义的 MW 例句。仅没有 sense 正文时使用 `shortdef`，不会给它拼接无关的 MW 例句。格式标记转换为纯文本，用 Vue 文本渲染，不执行 HTML。

Wiktionary 用例仅取同义项的 `type=example` 且没有独立文献引用的内容。Tatoeba 仅接受已批准、包含目标原词且许可/作者信息齐全的句子，原句和译文保留独立署名；词典已有例句不会被 Tatoeba 原句或译文覆盖。

中文缺失时，MyMemory 翻译所选简短英文解释并明确标注来源。自动翻译质量需核对；配额/网络错误不会填进释义。没有强制 AI 服务，不编造词典内容或例句。

## 发音与内容

解释/例句可以来自 Learners，同时由用户选用 Collegiate 的 MW 标注和同对象美式真人录音。音标与录音的来源、词条及读音对象保持一致；解释来源不替换用户的发音设置。详情页按字段显示来源。

## 保存、导出与许可

代理响应 `no-store`，不保存完整 MW 原始响应/文章；音频只在用户点击下载且来源允许时本地保存，见 [离线录音](offline-audio.md)。MW 默认不开启离线下载。仅用户确认收藏的简短学习摘录进入本机词条，不爬取、批量缓存或建设可再分发的词典库。免费 API 查询额度不等于无限期缓存或再分发授权，公开发布/扩大使用前应按账户协议确认具体权限及品牌要求。

MW 文本、用户修改的 MW 摘录、由其派生的中文翻译以及 MW 读音元数据均不打包进 JSON 备份；在导出许可明确前保守排除，单词及完整 FSRS 状态和事件仍保留。MW 内容需重新查询。开放词典/语料内容保留来源、作者、许可和修改标记后导出。

参考：[MW JSON 文档](https://dictionaryapi.com/products/json)、[MW 使用条款](https://dictionaryapi.com/info/terms-of-service)、[MW FAQ](https://dictionaryapi.com/info/frequently-asked-questions)。当前免费非商业规则为每部参考作品每日最多 1,000 次、最多两部，具体以账号协议为准。

## 配置与验证

配置示例见 [服务配置](setup.md#learners-英文解释与例句可选第二个-key) 和根目录 `.env.example`，修改 Key 后重启 Vite；Cloudflare 使用服务器 Secret。Key 不进入客户端。

当前 Collegiate Key 已真实联网返回 `meditate`：

- 英文解释：`to engage in contemplation or reflection`
- 对应例句：`He meditated long and hard before announcing his decision.`
- 中文自动翻译：`进行思考或反思`（供应商结果可能变化）。

独立 Learners Key 尚未配置；其内容路径、词义/例句解析和两枚 Key 隔离使用受控数据验证，不宣称已经连通用户的 Learners 账户。详细检查结果见 [验证记录](verification.md)。
