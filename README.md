# WordForge · 单词锻造所

无需账号即可运行的个人英语单词学习工具。当前提供 **Phase 1 本地 MVP，以及按需求增加的自动查词**；云端账号、跨设备同步和 PWA 仍未完成。

## 本地运行

使用 Node.js **24+**（推荐 `.nvmrc` 中的 Node 26）。本次验证环境为 Node 26.11.1 / npm 11.20.0。

```sh
npm ci
npm run dev
```

打开 http://localhost:5173 。不需要 `.env`、API Key、Supabase 或 Cloudflare 账号。数据按浏览器源隔离：更换域名、端口或设备不会自动共享词库。

添加时只输入英文，停顿约 0.9 秒或按 Enter 即查词，自动补全英文解释、例句、中文释义和音标，确认后收藏。英文解释与例句是直接展示的必填学习内容；查询暂缺时可明确选择“先收藏，稍后补全”，词库和详情会提示待补全。查词需要联网；查询失败可以重试或手动添加，不影响已有词库复习。

```sh
npm run typecheck
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
# 可选：需要 Docker，使用独立的临时 PostgreSQL，不连接云端
npm run test:db
npm run build
npm run preview
# 运行全部检查
npm run check
```

Playwright 使用 `channel: chromium`，可以使用完整 Chromium 的新无头模式。测试会自动启动端口 4173 的 Vite 服务。移动项目是 **Chromium 的 iPhone 13 视口与触摸模拟，不是真机 Safari**。

## 已实现

- Vue 3 + TypeScript 严格模式、Pinia、Vue Router、Vite、Tailwind CSS 4。
- 中文响应式首页：到期卡片、今日新增、今日完成、连续学习天数、最近七天复习与最近收藏。所有统计由真实本地数据计算，初始词库为空。
- 自动查词添加、手动回退、编辑、搜索、标签、归档恢复和永久删除；规范化后检测重复词。添加一个单词会创建三张独立卡片。
- 配置 MW Key 后自动获取简短英文释义与同词义例句；独立 Learners Key 优先，缺少时使用当前配置的 Collegiate / Learners / Intermediate 产品。免 Key 模式使用 Wiktionary（经 Kaikki）定义与同词义用例；缺例句时以 Tatoeba 开放语料补充并标明未按词义匹配。缺中文时以明确标注的 MyMemory 自动翻译补充。查询取消、旧响应丢弃，查询期间的个人修改不会被结果覆盖。
- 词义识别：先隐藏中文答案，用户主动显示后评级。
- 普通拼写：中文提示、精确比对、忽略大小写和首尾空白；禁用自动补全、自动纠错、自动大写及拼写检查属性。
- 离线录音：播放时复用同一次 MP3 响应自动保存，也支持提前按词/批量下载、停止/重试、来源和已下载标记、大小统计、单份移除/全部清理及申请持久存储。配套录音按 URL 去重，单份最多 2 MB，总上限 200 MB；保存失败不打断播放，清理不删除单词和复习记录。开放许可按文件验证，MW 沿用服务器离线许可开关。
- 听写：用户点击才发音，优先所选音标配套的美式真人录音，回退系统 `en-US` 语音时明确提示；支持重播和语速选择。发音失败可跳过，跳过不生成复习事件。
- FSRS：使用官方维护的 `ts-fsrs 6.0.0`，明确固定 FSRS-7 模型、90% 保持率及学习步长；每种能力单独调度。
- 错误拼写只能评 Again；重输是巩固练习，不改变首次答案及客观失败结果。
- IndexedDB 持久化；卡片更新和不可变复习事件在同一事务中保存。成功后才进入下一题，空间不足等失败会保留题目并允许幂等重试。
- 同浏览器多标签页使用卡片 `version` 检测并发冲突；过期版本拒绝写入，用户重新加载复习，不拿旧快照覆盖新状态。
- JSON 导出全部个人单词、完整 FSRS 状态、复习日志与算法配置版本。
- 桌面输入聚焦、Enter 提交、Alt+P 发音、显示答案后 1–4 评级（输入框中不触发评级）。

## 使用示例

1. 在“我的词库”添加 `meditate`，等待释义、音标和例句自动填好，点击“添加到词库”。无需自行填写；可在保存前修改或选择其他词性。
2. 在“专注复习”选择“拼写训练”，提交 `meditate` 会判对；提交 `mediatate` 会判错。
3. 答错后可以展开“再拼一遍”练习，但本次只能按 Again 保存。
4. **选择评级才正式保存一次复习**。刷新不会丢失已保存的单词、卡片和历史；尚未评级的当前作答、队列和计时不持久化。
5. FSRS 会计算下一次时间。Again 往往安排短期重学，Good / Easy 可能安排数日后；不把所有新词强制安排在明天。
6. 定期在“数据与设置”导出 JSON。当前不提供备份恢复 UI，请保留文件，不要清除浏览器数据。

## 架构和关键文件

```text
src/
  views/             首页、词库、详情、复习、数据设置
  components/        单词编辑对话框、发音按钮、SVG 图标
  stores/library.ts  视图状态、保存状态与数据刷新
  domain/            数据模型、精确拼写规则、到期选择、统计
  adapters/
    database.ts      IndexedDB 事务、唯一约束、事件幂等与版本检查
    scheduler.ts     唯一解释 ts-fsrs API/状态结构的适配层
    audio.ts         本地配套录音优先、在线录音、Web Speech 后备
    buffered-audio.ts 用户点击时解锁 Web Audio、同一响应解码播放及取消
    audio-cache.ts   独立 IndexedDB 音频与署名、大小限制、下载校验
    dictionary.ts    同源查词客户端、取消与超时
    backup.ts        版本化 JSON 导出
server/              统一查词代理与 MW / Kaikki / Tatoeba 适配器
functions/api/       Cloudflare Pages 查词 / 发音 / 录音下载 Function
tests/               学习规则、FSRS、存储、并发、词典和音频测试
e2e/                 桌面及移动视口的浏览器工作流
supabase/migrations/ Phase 2 数据库基础（尚未接入前端）
supabase/tests/      权限隔离、所有权外键、幂等及事务 SQL 测试
scripts/test-db.mjs  独立临时 PostgreSQL 测试容器
docs/                后续服务配置与发音来源规则
```

所有时间用 UTC ISO 8601 存储，本地时区显示。连续学习天数按当前设备本地日历计算。词库以小写、收敛内部空白的 lemma 防重；作答只忽略首尾空白和大小写，内部空格、标点及字母必须完全匹配。

词库编辑不会重置历史。永久删除会连同对应卡片及其复习事件一并删除，需明确确认；归档只暂停出题，保留状态。

依赖均固定版本，`package-lock.json` 固定传递依赖。已查看 [Vite 官方环境要求](https://vite.dev/guide/)、[Tailwind Vite 安装说明](https://tailwindcss.com/docs/installation/using-vite) 和 [ts-fsrs 官方 README](https://github.com/open-spaced-repetition/ts-fsrs)。当前 TypeScript 7 超出 `typescript-eslint 8.72.1` 声明支持的 `<6.1` 范围，所以使用兼容的稳定版 **6.0.3**。

## 发音与词典来源

在“数据与设置 → 音标与发音来源”选择默认 **Wiktionary IPA** 或 **Merriam-Webster 标注**；添加或编辑单词时也能单独切换来源、选择配套读音。默认来源用于新词，已有词需编辑后保存，不会因改设置而批量覆盖。手动修改单词或音标会解除旧录音关联。详见 [发音规则](docs/pronunciation.md)。

播放策略可以选“优先配套真人录音，失败后用系统语音”“只用配套真人录音”或“只用系统 en-US 合成语音”。关闭回退后无录音会明确提示并允许跳过，绝不自动切换 TTS。合成语音不被标为词典音标的配套读音。

配置 MW Key 不会把已有单词的 Wiktionary IPA 自动改成 MW 标注。详情页可点击 **换用 MW 音标与真人录音**，查询并保存同一读音的标注和美式录音，保留释义与学习记录；查询失败保留原内容。新词默认来源仍在“数据与设置 → 默认音标与录音来源”选择。没有可确认的美式配套录音时，界面会说明使用系统语音的原因；Wiktionary 未标注美式口音的 IPA 显示“美式变体未确认”。正常在线播放 MW 录音无需开启离线存储开关。

MW **读音及简短学习内容适配器已实现**。现有 `MERRIAM_WEBSTER_API_KEY` + `MERRIAM_WEBSTER_DICTIONARY` 同时支持发音及英文解释/例句；额外设置 `MERRIAM_WEBSTER_LEARNERS_API_KEY` 后，解释与例句优先使用 Learners 的简单英语，发音仍使用原配置产品。API Key 只在服务器读取，更新 `.env.local` 后重启 Vite；Cloudflare 使用同名服务器 Secret。已用当前 Collegiate Key 实际取得 meditate 的英文定义、对应例句及自动中文翻译；独立 Learners Key 尚未配置，其新内容流程使用受控数据及官方结构验证。详见 [英文解释与例句](docs/learning-content.md)。

保存和 JSON 备份保留公开许可内容的来源、作者、许可与个人修改标记：Wiktionary 文本 CC BY-SA 4.0，Tatoeba 仅接受已识别开放许可的句子；不复制词典引文。允许离线存储的录音在播放时自动保存，也可提前下载；独立本机数据库保存 MP3、作者、来源和许可，优先离线播放。JSON 备份不打包音频。再次分发文本须保留对应许可及署名。MyMemory 有公共配额，翻译质量需自行核对。

MW 只保留用户确认收藏的一条简短解释、例句及选定读音，用于本机个人学习，不存储完整响应/文章；MW 音频默认不缓存，取得离线许可后才能按服务器配置下载；不将免费查询等同于长期缓存或再分发授权。在导出许可明确前，JSON 备份剔除 MW 文字、修改后的摘录、派生译文及音标录音，保留单词、开放内容和完整学习状态。来源/播放偏好按当前浏览器设备保存，不随账号同步。

产品设置 `MERRIAM_WEBSTER_DICTIONARY` 支持 `collegiate`（默认、MW 标注）、`learners`（Learners、IPA）、`sd3`（Intermediate Dictionary、MW 标注），必须搭配该产品自己的 Key。已有 Learners Key 已实际成功获取 meditate 的 IPA 与录音；不能使用它访问 Collegiate。建议新申请选择 Collegiate + Learners，以 Collegiate 作为主要来源。发音使用一个指定产品；学习内容可以额外配置一个 Learners Key，不会将不同产品的 Key 混用。

查词会将英文发送给 Kaikki、Tatoeba 及已配置的 MW 产品；缺中文释义时会向 MyMemory 发送简短英文解释。复习答案及进度不上传。代理有输入校验、超时、响应大小限制，响应 `no-store`。当前没有公共部署的账户限流，公开高流量站点还需配置限流和配额保护。

## 下载录音与空间管理

点击播放即自动保存允许离线存储的配套录音：一次 MP3 请求同时用于 Web Audio 播放和 IndexedDB 保存，之后从本机播放，无需再点下载。点击时先解锁音频，再异步请求文件；保存失败会提示原因并继续播放。单词详情仍可**下载录音，离线播放**，提前准备；保存后显示大小、作者及许可。同词三种训练共用同一个文件。数据与设置 → **离线录音** 可下载当前词库、停止任务、失败后重试、查看占用和逐份/全部清理。已有文件不重复下载；不自动更改发音来源。详见 [离线录音说明](docs/offline-audio.md)。

Wikimedia 通过官方 Commons 文件元数据验证作者、开放许可和 MP3 地址的一致性，不要求 Key。MW 免费 Key 不自动启用音频下载：取得账户离线存储许可后设置服务器 `MERRIAM_WEBSTER_AUDIO_CACHE_LICENSED=true` 并重启/重新部署；此变量不代表应用替你取得授权。当前默认关闭。若要使用免 Key 下载，可在单词编辑器切换 **Wiktionary** 配套音标与录音并保存，再点击下载。

本功能只增加音频离线能力，没有提前实现完整离线同步或 PWA。下载按设备保存，不随 JSON 导出或账号同步；浏览器可能回收存储，申请持久存储也不能防止用户主动清理。

## 验证范围

Vitest 覆盖正确/错误拼写、重复添加、独立卡片、官方 FSRS 调度对照、UTC 跨天和本地日历统计、重开数据库持久化、事务、事件重试、防篡改评级、多标签页冲突、归档和删除、JSON 状态完整性。

Playwright 覆盖添加编辑搜索、答案隐藏、Enter 提交、答错后练习、保存故障与重试、跨日到期、刷新恢复、听写及无音频跳过、已加载界面断网复习、导出和多标签页冲突。语音由可控浏览器替身验证调用与失败流程，**没有将系统真实出声或 iPhone Safari 兼容性当作已验证结果**。

实际检查与测试数量见 [验证记录](docs/verification.md)。数据库测试提供最小 `auth.users` / `auth.uid()` 与角色替身，验证真实 PostgreSQL RLS 与权限，**不等同于 Supabase Auth 或跨设备同步联调**。音频自动测试验证调用和来源回退，不代表已实测听到声音。

## Phase 2 数据库基础

[初始 migration](supabase/migrations/202611050001_initial_schema.sql) 提供三张私人数据表、所有权复合外键、唯一约束、常用索引、RLS 和 `submit_review` RPC。它还没有被前端调用。

[开放内容元数据 migration](supabase/migrations/202611050002_open_dictionary_metadata.sql) 为后续同步保留字段署名和配套录音元数据，校验结构及 lemma。当前本地学习不依赖这些 SQL；后续同步客户端还需明确映射实际发音来源。

`submit_review` 锁定所属单词及卡片，检查所有者、预期版本、客观答案、评级和调度字段一致性，原子追加事件并更新卡片。相同 UUID 与相同内容重试返回原事件；内容不同或版本冲突拒绝。用户不能直接 UPDATE 卡片或 INSERT/UPDATE/DELETE 复习事件。永久删除词条时可以级联删除对应历史。

FSRS 在客户端由官方库计算；SQL 不重新实现遗忘算法，也不独立证明客户端提交的算法计算正确。尚需实现单词/三卡片原子创建、首次本地历史导入、账户隔离缓存和在线同步客户端，才可用于完整 Phase 2。

## 下一阶段与外部配置

本次未配置 Supabase / Cloudflare，未部署线上服务；免 Key 查词与当前 Collegiate Key 的释义/例句查询已实际联网验证。配置模板见 [.env.example](.env.example)，具体步骤见 [服务与部署说明](docs/setup.md)。只填写变量不会启用尚未实现的功能。

| 阶段 | 状态 |
| --- | --- |
| Phase 1 本地 MVP | 已实现，见上面的检查与测试命令 |
| Phase 2 账号与在线同步 | SQL / RLS / 原子复习 RPC 基础已提供并通过本地 PostgreSQL 测试；认证、客户端同步和 Supabase 实际联调尚未完成 |
| Phase 3 词典与 PWA | 按最新需求增加免 Key 查词、来源设置、MW 读音及学习内容适配器；Collegiate 内容实测通过，PWA / 部署未完成 |
| Phase 4 增强功能 | 未提前实现：第一反应输入、离线队列同步、批量导入、AI 等 |

## 已知限制

- 本地模式不跨设备同步。浏览器清理、配额回收、隐私窗口可能影响数据保存，请使用普通窗口并定期导出。
- 当前没有 Service Worker / Manifest / 安装提示；**不能离线首次启动或保证离线刷新**。已加载的本地复习界面可以断网继续；下载完成的配套录音可在已加载界面中断网播放；未下载的录音和部分系统语音仍需要网络。
- Web Speech 的声音、语速与可用性由系统决定。浏览器属性无法绝对禁止第三方键盘自身的建议栏；应用不提供任何答案提示。
- 不做第一反应严格判分，普通模式允许用户在首次提交之前编辑输入。
- 首页每 15 秒更新到期数量，切换回来会重新读取存储；进入复习时再次读取，并固定本轮队列。新到期或跳过的卡片可在下一轮出现。
- 尚未评级的作答不算已完成记录；并发冲突后需要重新开始本轮。
- 自动查词不保证每个词都有中文、音标或例句。英文解释和例句不再作为选填；缺失时需要重试或使用明确的待补全收藏入口。音标可留空，中文缺失可重试或手动补充。MyMemory 匿名额度为每日 5,000 字符（供应商策略可能变化）。
- 当前没有注册登录、CSV、JSON 恢复、AI、线上同步和 PWA 安装功能。
- Vite 的开发与预览服务内置查词代理；仅将 `dist` 上传到普通静态主机不会提供 `/api/dictionary`，Cloudflare Pages 必须同时发布 `functions/`。
