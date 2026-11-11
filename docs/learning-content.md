# 英文解释与例句

查词结果现提供可展开的语料词频标签，标签输入支持常用标签点选；详见 [词频与常用标签](word-frequency.md)。

添加/编辑页面直接展示英文解释和英文例句，正常保存要求两项非空，不再折叠为选填。仍只需输入英文单词，服务自动补全，供用户核对。详情页及复习答案优先展示中文释义，简单英文释义可逐词义展开或收起；设置中可开启默认展开英文释义及显示例句翻译。多个常见词义分别保存词性、英中释义及对应双语例句，不合并成长文本。

没有 Key、例句缺失或网络失败时，提供重试、手动填写及明确的“先收藏，稍后补全”入口。待补全状态由实际缺失字段计算，在词库/详情可见；不会迁移或重置已有单词和 FSRS 历史。旧词需编辑并重新查词，配置变化不会自动覆盖个人内容。

## 来源与优先级

| 来源 | 提供内容 | 配置与限制 |
| --- | --- | --- |
| [MW Learners](https://dictionaryapi.com/products/api-learners-dictionary) | 学习者英文解释、同词义用法例句；官方介绍近 10 万词/短语、超过 16 万用例 | 优先使用独立 `MERRIAM_WEBSTER_LEARNERS_API_KEY`；免费非商业配额受账户条款限制 |
| [MW Collegiate](https://dictionaryapi.com/products/api-collegiate-dictionary) | 较全面的英文解释、部分词义附例句 | 没有独立 Learners Key 时使用已配置的主产品/Key；当前用户的 Collegiate Key 已实测成功 |
| [Wiktionary / Kaikki](https://kaikki.org/dictionary/English/) | 免 Key 英文解释、同词义的编写用例、中文和读音 | 无 MW 配置或查询失败/无词条时回退；不复制具有独立版权的书籍引文 |
| [Tatoeba](https://api.tatoeba.org/) | 免 Key 英文语料句及可用中文译文 | 只在单词仅有一个词义且缺例句时补充，不复用于多个词义；注明“独立语料例句，未按本词义匹配”，有些词无合适短句 |

主配置也支持 `learners` 和 `sd3`（Intermediate），必须使用各自产品的 Key。不会拿 Collegiate Key 请求 Learners，也不会自动轮询其他产品。独立 Learners 失败时回退开放词典，不偷偷改用另一枚 Key。

MW 从 `def[].sseq` 的 sense 中同时提取 `dt` 英文解释和 `vis[].t` 例句，支持分支/分义结构。MW 与 Wiktionary 均返回所有通过现有内容校验的词义，不设数量上限，保留词典原始顺序，不按是否有例句重新排序；缺例句的词义不借用另一词义的 MW 例句。仅没有 sense 正文时使用 `shortdef`，不会给它拼接无关的 MW 例句。格式标记转换为纯文本，用 Vue 文本渲染，不执行 HTML。

当前来源未提供可用于统计各义项实际使用占比的数据，词典顺序不等于频率排名。[MW 普通词典的排序说明](https://www.merriam-webster.com/help/explanatory-notes/dict-definitions)明确按词义出现的历史先后排列；学习者词典的编排也不能换算成百分比。DeepSeek 补全时一并给出学习优先级建议，页面据此默认展开优先掌握的词义，其余折叠；不生成使用频率百分比或把 AI 建议当作语料统计。未评估数据保留词典顺序并完整显示，详见 [学习优先级](bilingual-learning.md#使用)。

Wiktionary 用例仅取同义项的 `type=example` 且没有独立文献引用的内容。Tatoeba 仅接受已批准、包含目标原词且许可/作者信息齐全的句子，原句和译文保留独立署名；词典已有例句不会被 Tatoeba 原句或译文覆盖。

中文缺失时，只使用已配置的 DeepSeek，根据目标词、词性和各词义的英文解释及例句补全中文，显示 AI 来源并允许修改；不调用 MyMemory 或其他翻译服务。词典/语料已有的中文和个人修改保留，未配置或失败时可手动填写。编辑已有词时，可点击“DeepSeek 重新翻译”替换未修改的旧 MyMemory 译文，核对后保存；失败不丢失旧内容。详见 [多词义与 DeepSeek](bilingual-learning.md)。

## 发音与内容

解释/例句可以来自 Learners，同时由用户选用 Collegiate 的 MW 标注和同对象美式真人录音。音标与录音的来源、词条及读音对象保持一致；解释来源不替换用户的发音设置。详情页按字段显示来源。

## 保存、导出与许可

代理响应 `no-store`，不保存完整 MW 原始响应/文章；音频在用户点击播放或下载且来源允许时复用响应本地保存，见 [离线录音](offline-audio.md)。MW 默认不开启离线下载。仅用户确认收藏的简短学习摘录进入本机词条，不爬取、批量缓存或建设可再分发的词典库。免费 API 查询额度不等于无限期缓存或再分发授权，公开发布/扩大使用前应按账户协议确认具体权限及品牌要求。

个人 JSON 备份完整保留已保存的 MW 文本、用户修改内容、中文翻译、AI 字段、音标及录音元数据、来源、作者、许可和修改标记，同时保留完整 FSRS 状态与事件。恢复到新词库后无需重新查询这些已有内容；旧版被删减的备份需从仍有原数据的设备或云端重新导出。

参考：[MW JSON 文档](https://dictionaryapi.com/products/json)、[MW 使用条款](https://dictionaryapi.com/info/terms-of-service)、[MW FAQ](https://dictionaryapi.com/info/frequently-asked-questions)。当前免费非商业规则为每部参考作品每日最多 1,000 次、最多两部，具体以账号协议为准。

## 配置与验证

配置示例见 [服务配置](setup.md#learners-英文解释与例句可选第二个-key) 和根目录 `.env.example`，修改 Key 后重启 Vite；Cloudflare 使用服务器 Secret。Key 不进入客户端。

当前 Collegiate Key 已真实联网返回 `meditate`：

- 英文解释：`to engage in contemplation or reflection`
- 对应例句：`He meditated long and hard before announcing his decision.`
- 中文自动翻译：`进行思考或反思`（供应商结果可能变化）。

当前已检测到独立 Learners Key 配置；本轮真实请求因服务器 DNS `ENOTFOUND` 失败。内容路径、词义/例句解析和两枚 Key 隔离使用受控数据验证，不宣称已验证该 Key 的实际鉴权。详细检查结果见 [验证记录](verification.md)。


## 词形与派生词

按 [MW 官方 JSON 文档](https://dictionaryapi.com/products/json#sec-2.ins)，从 `ins[].if` 读取完整拼写、`il` 读取词典提供的标签，从 `uros[].ure` / `fl` 读取派生或相关词及词性。去掉 MW 的音节分隔符 `*`，去重并最多保留 40 项。不把 `ifc` 的缩写词尾拼接成猜测的词形，不把 `meta.stems` 的检索词列表当作可靠词族，不根据数组位置或后缀猜测过去式/过去分词。MW 不一定提供完整关系或时态标签。

详情及复习答案提供“词族参考”，分别展示“基础词与派生词”和“词形变化”，保留原始词性、标签及来源。答题前不显示这些参考，拼写只接受当前词的准确拼写；例如 commuter 的答案不能用 commute 代替。

“单独收藏”会查询目标词自己的 Learners 释义/同义项例句，发音仍由所选词典单独配对。关闭窗口不保存；确认收藏才创建该词自己的三张卡片。参考词不自动加入词库或继承掌握程度。复习中收藏相关词后回到原题，新词从下一轮开始出现；只有原题评级才产生复习事件。

已收藏词展示自己的中文释义及“查看已收藏”，归档词标明状态。详情页可直接打开目标词；复习中在当前答案内展开该词内容，避免离开尚未保存的题目。已保存的明确关系支持反向查看，例如 commuter 保存了基础词 commute，即使 commute 后续查询没返回关系，也能展示 commuter 作为相关词。反向基础词关系不足以判断是分词还是派生词时，只标“相关词”，不猜测语法分类。

查 `dedicated` 时，MW 有时只返回原词 `dedicate` 的条目。此时仅根据明确的 `ins` 匹配保留原词关系，不把 `dedicate` 的释义或读音冒充 `dedicated` 的独立词条；尝试免费词典，仍缺内容时可使用 DeepSeek。Learners 无结果或请求失败会明确提示，不悄悄改用更难的 Collegiate 英文解释。

查 `commuter` 时，如果 MW 明确在 `commute` 的 `uros[].ure` 中列出 commuter，则将 commute 保留为词族参考，排除该词头的替换建议，继续查询 commuter 自己的内容。没有独立释义时尝试免费词典，已配置 DeepSeek 且没有其他候选时自动补齐缺失内容；不套用 commute 的释义或录音。普通屈折词形及拼写候选仍保留显式“改查”入口。未提供关系的旧词需要重新查词并保存才能补充，应用不按后缀生成词族。

查 `ceremonies` 等词形时，MW 返回的另一词头不再完全丢弃。接口的可选 `headwords` 保留最多 6 个候选（含来源），由已知完整词形关系、`meta.stems` 对当前检索词的精确命中或官方字符串拼写建议产生；不将检索关联当成已确认的单复数/词族关系，不自行删后缀。候选仅用于“改查 ceremony”等显式操作，不把 `ceremony` 的释义或发音写入 `ceremonies`。

选择候选后，编辑器修改英文单词字段，取消旧查询并清除旧来源，再查询新的拼写；释义继续优先 Learners，读音继续使用所选来源。已有同名词会被重复检查拦截，只有保存才写入数据。用户也可保留原拼写使用手动输入或手动 AI；提供候选时不自动触发 AI 生成替代内容。MW 不返回相关词头或拼写建议时，不保证能恢复原词。此流程无需新环境变量或数据库迁移。

旧词通过“编辑单词 → 重新查词 → 保存修改”更新。重新查询会用新的 Learners 词义替换未修改的旧词典词义，保留手动/已编辑/AI 内容、已选配套读音和所有复习状态。配置改变不自动重写整份词库。

元数据保存在可选 `enrichment.wordForms` 中，旧数据无需 IndexedDB 升级；SQL 的第四份 migration 校验其结构和唯一性。个人 JSON 备份完整保留已保存的 MW 词形关系及其来源，恢复后可直接显示词形、词族并重建相关统计。
