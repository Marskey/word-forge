# 发音来源规则

用户偏好：优先词典的美式真人录音，音标与录音保持同一来源和词条。不把词典音标说成系统合成语音的配套标注。

## 当前自动查词

- 通过 [Kaikki English](https://kaikki.org/dictionary/English/) 获取 Wiktionary 结构化数据；目前使用 IPA，不是 MW 标注。
- 同一个 sounds 对象有美式 IPA 与录音时，直接成对保留。若分开提供，仅在同词条有唯一美式 IPA 和唯一美式录音，或仅有唯一通用 IPA 与唯一美式录音时关联。
- 多个无法确认对应关系的变体不配对；英式 IPA 不与美式录音拼接。
- 仅播放 HTTPS Wikimedia Commons MP3。保留文件原页链接，用户可查看上传者和该录音的具体许可。播放时自动保存已核验开放许可的录音，复用同一次 MP3 响应；也可提前手动下载。署名与文件一并本地保存，不打包到 JSON 备份。
- `src/domain/content.ts` 的 `DictionaryPronunciation` 绑定来源、词条、方言、标注制式、转写及配套录音。手动更改单词/音标后不能沿用旧录音。
- `src/adapters/audio.ts` 统一播放与取消。顺序为已下载的配套录音 → 同来源在线录音 → 明确标记的系统 en-US 合成语音 → 明确失败、允许跳过。播放失败切换时立即更新来源说明，不自动播放、不叠加播放，离开页面停止。
- 系统 TTS 的声音取决于设备，未保证与词典转写完全一致；听写在显示答案前不输出词条、来源链接或字幕。

## 内容与许可

词典文字来自 [Wiktionary](https://en.wiktionary.org/wiki/Wiktionary:Copyrights)（经 Kaikki），依 CC BY-SA 4.0 保留作者、原页和许可链接。只提取简短定义/翻译，不复制具有独立版权的引文。

短例句来自 [Tatoeba 官方 API](https://api.tatoeba.org/)，仅接受有作者及已识别开放许可（CC BY 2.0 FR、CC BY 4.0、CC0 1.0）的已批准句子，保留原文与译文各自的署名。不把相关词形当作用户查询的原词。

没有中文翻译时，以 [MyMemory 公共接口](https://mymemory.translated.net/doc/spec.php) 翻译短英文解释，并标记“自动翻译”。匿名 [额度](https://mymemory.translated.net/doc/usagelimits.php) 为每日 5,000 字符，单段最多 500 UTF-8 字节；不上传用户答案、完整词典文章或学习历史。额度耗尽/失败不填入错误消息，允许重试或手填。

本地数据库和 JSON 备份保留这些公开内容的来源、作者、许可及修改标记。再次分发应遵守原内容的署名/相同方式共享等许可；音频仅导出 URL 与文件页面，不分发文件。所有外部文本使用 Vue 文本插值，不能直接 `v-html` 渲染。

## Merriam-Webster 与来源设置

产品可以通过服务器变量 `MERRIAM_WEBSTER_DICTIONARY` 指定 `collegiate`、`learners` 或 `sd3`；默认 collegiate。Learners 使用 `hwi.prs[].ipa`，其他两个使用 `hwi.prs[].mw`，录音始终取自同一 prs。保存所选产品身份，界面将 Learners 正确标为 Merriam-Webster IPA，不标成 Wiktionary 或 MW 自有转写。

“数据与设置”保存新词的默认来源及播放策略；每个单词的编辑器可覆盖来源。切换来源时请求 `/api/pronunciation`，成功后同时应用音标和同一读音的录音，多个读音可选择。查询失败、未配置、无结果或旧响应过期时保留旧读音，不悄悄混搭。保存单词才持久化选择，不重置卡片或复习历史。

详情页另提供“换用 MW 音标与真人录音”，优先选择返回结果中有可用美式录音的读音，一次保存配套标注与录音。不触发自动播放、不改变全局默认来源或播放策略；失败时保留原内容，使用已有更新时间检查防止覆盖其他标签页的修改，离开词条则取消尚未完成的查询。

以 collegiate 为例，实际 Kaikki 数据含两个未标注口音的 IPA `/kəˈliːd͡ʒi.ət/` 和 `/kəˈliːd͡ʒət/`，另有澳式录音及无法可靠分配到上述某一变体的 General-American 音频。因此保留 IPA、标明“美式变体未确认”，不猜测配对；真人优先策略明确提示改用系统语音。MW Collegiate 实际返回 `kə-ˈlē-jət` 与 `colleg05.mp3` 的同一 prs 对象，可在详情页切换。IPA 和 MW 重拼标注体系不同，不能仅根据外观将 IPA 判为错误。启用 MW Key 不会回写已有词条的来源；在线播放与离线存储权限开关相互独立。

`server/providers/merriam-webster.ts` 已实现 MW 读音解析，从同一个 `hwi.prs` 对象读取 `mw` 与 `sound.audio`；不取 inflections 或其他词头的读音，排除明确英式/其他地区标记。音频目录按官方 bix / gg / number / 首字母规则构造。`server/pronunciation.ts` 在服务器读取 Key，并屏蔽可能包含 Key 的上游错误。已实际使用本地配置的 Key 请求官方接口，返回 HTTP 200 纯文本鉴权失败；代码会识别并提示 Collegiate 权限问题，不将它伪报为超时。后续已确认原 Key 属于 Learners，并成功取得其 IPA 与配套录音；Collegiate 权限仍不能混用。

本地 `.env.local` 或 Cloudflare Secret 配置 `MERRIAM_WEBSTER_API_KEY` 后，在设置/编辑器选择 MW。完整步骤见 [配置说明](setup.md)。读音接口只返回必要读音；独立内容接口可返回一条简短解释和同词义例句，不复制完整文章或原始 JSON。选定读音用于本机个人学习，导出授权未确认前备份剔除 MW 文字、相关译文及音标与录音；MW 录音默认不缓存；取得账户离线存储许可并启用服务器配置后可下载，音频不随备份分发。

播放策略支持优先录音/明确 TTS 回退、仅真人录音、仅系统语音。仅真人模式找不到录音或播放失败会提示并允许跳过，不自动合成；仅系统语音模式不请求真人音频，音标依然明确为词典参考。

已查看 [MW JSON 文档](https://dictionaryapi.com/products/json) 和 [使用条款](https://dictionaryapi.com/info/terms-of-service)。免费条款要求非商业、每个 reference work 每日最多 1,000 次查询，且不超过两个 reference works。接入前仍需确认账户协议中的署名、logo、缓存、中文改写及导出授权；免费查询额度不代表长期存储或再分发授权。未获许可的 MW 原文不能沿用当前开放内容的持久化/导出策略。

英文解释与例句的来源优先级、单独 Learners Key 及降级规则见 [学习内容说明](learning-content.md)。解释来源与发音选择独立；音标与录音仍必须成对切换。

已保存录音会预先从本机存储准备，以便点击播放时同步调用浏览器音频；首次自动保存路径在点击时同步解锁 Web Audio，再请求一次 MP3，复用其原始压缩字节播放和保存。MW 自动保存沿用服务器离线许可开关，默认关闭。不更改音标/来源，最多保留四份播放缓冲，离开或清理时停止播放，清理/淘汰缓冲时释放对象 URL。下载、许可验证及浏览器存储限制见 [离线录音](offline-audio.md)。
