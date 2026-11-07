# 后续服务与部署配置

当前本地学习、免 Key 自动查词、可选 MW 读音适配器可用。Supabase 账号同步与 PWA 仍未完成，当前 Collegiate 内容查询已实测通过；本页区分现有部署入口与后续配置。

## 当前自动查词（不需要账号）

`npm run dev` 和 `npm run preview` 均在同源 `/api/dictionary?word=meditate` 提供服务端代理。无 Key 时英文词条发送给 Kaikki 与 Tatoeba；缺少中文释义和例句翻译时只调用已配置的 DeepSeek，见下节。不使用 MyMemory 或其他翻译服务。词典代理响应不缓存，复习答案/进度仍仅保存在本机。

供应商不可用、网络受限或 DeepSeek 额度不足时，显示部分结果和明确提示，可以重试或手动添加。并非每个词都有音标、中文或例句。免费默认读音是 Wiktionary IPA + 配套美式录音，可独立切换为 MW；英文解释和例句是主要必填内容，暂缺时可明确选择待补全收藏。

生产须发布 `functions/api/dictionary.ts`、`functions/api/pronunciation.ts` 、`functions/api/audio-download.ts` 和 `functions/api/learning-content.ts`，不能仅托管 `dist`。目前尚未在 Cloudflare 实际部署。若面向公众开放，需另外配置请求限流/配额保护。

## DeepSeek 双语内容补全（可选）

1. 在 https://platform.deepseek.com/api_keys 创建自己的 API Key，并确认账号可调用 API。
2. 在已有 `.env.local` 填写 `DEEPSEEK_API_KEY=你的Key`，保留原 MW 配置。模型由 `DEEPSEEK_MODEL` 指定，默认 `deepseek-chat`。不要加 `VITE_` 前缀。
3. 终端 Ctrl+C 停止当前 Vite，再运行 `npm run dev`（预览同样需要重启）。在“数据与设置 → DeepSeek 内容补全”刷新配置状态；“已配置”只说明服务器读取到变量，不代表真实鉴权已成功。
4. 添加单词，查词后缺少内容会自动补全，或点击“DeepSeek 补全缺失内容”。失败显示配置/额度/网络提示，保留词典和个人输入。旧 MyMemory 译文可在编辑词条时点击“DeepSeek 重新翻译”后保存。真实调用取决于账号权限、额度、模型与网络，验证范围见 [验证记录](verification.md)。
5. Cloudflare Pages 对应生产/预览环境将 `DEEPSEEK_API_KEY` 设置为 Secret、`DEEPSEEK_MODEL` 设置为服务端变量，再重新部署。Wrangler 本地 Functions 使用未提交的 `.dev.vars`；不要在网页填写密钥。

请求只含当前单词及词义内容，不含复习历史。缓存、来源、兼容和模型接口说明见 [多词义与 DeepSeek](bilingual-learning.md)。

## Phase 2：Supabase

1. 打开 https://supabase.com/dashboard ，创建个人项目，选合适区域，保存数据库密码。
2. 在项目的 Connect / API Keys 页面复制 Project URL 与 **publishable key**。旧项目使用公开的 anon key 也需确认权限；绝不把 service-role/secret key 作为 `VITE_` 环境变量。
3. 复制 `.env.example` 为 `.env.local`，填写 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_PUBLISHABLE_KEY`。
4. Authentication → Providers 开启 Email / Password；配置邮件确认和生产 SMTP。开发时优先保留确认流程，并检查收件箱。
5. Authentication → URL Configuration：将生产 HTTPS 域名设为 Site URL，允许开发及密码重置回调，例如 `http://localhost:5173/**`；生产只允许自己的明确域名。
6. 后续认证 UI 需要实现邮箱注册、登录、会话保持、退出、忘记密码及重置回调。当前版本不会读取上述变量或显示假登录入口。
7. 按顺序应用 `supabase/migrations/` 中按文件名排序的全部四份 SQL 文件，可在新项目 SQL Editor 执行或后续使用 Supabase CLI。001 建立三张私人表、所有权外键、唯一约束、索引、RLS 和原子复习 RPC；`202611050002` 为开放词典署名与配套录音信息预留 `enrichment`；`202611060001` 增加独立双语词义和 AI/混合来源标识；`202611060002` 校验词形/派生词元数据，均不启用客户端同步。`supabase/tests/bootstrap.sql` **只用于独立本地 PostgreSQL，不要在真实 Supabase 项目执行**。实际接入时还需用两个真实账号验证读取、写入、RPC、跨用户外键和事件不可变性。
8. 在线同步策略：服务端已确认记录为权威；词条逐项写入，卡片带预期 `version` 原子提交；事件 UUID 不变，重试去重。冲突拒绝旧版本并重取云端，不上传完整本地快照覆盖。
9. 本地词库首次导入必须由用户确认目标账号，按规范化 lemma 去重，保留已存在的学习历史；为不同账号隔离本地缓存，退出时不能将上一账号的数据自动上传到下一账号。

填好变量后，需要继续实施 Phase 2 客户端与联调才能跨设备使用；仅创建项目不会自动同步。

## Merriam-Webster 音标与配套录音

支持三种匹配配置：`MERRIAM_WEBSTER_DICTIONARY=collegiate`（Collegiate、MW 标注，默认）、`learners`（Learners、IPA）、`sd3`（Intermediate Dictionary、MW 标注）。`MERRIAM_WEBSTER_API_KEY` 必须是该产品自己的 Key；同一账号的两个 Key 也不能混用。用户已有的 Learners Key 已实际请求成功，返回 `meditate` 的 IPA 和配套录音；它不能访问 collegiate 或 sd3。

若重新申请两个 API，建议 Collegiate Dictionary 作为 MW 标注的主要来源、Learners Dictionary 作为面向学习者的备用。发音使用主产品/Key；英文学习内容可用第二个 Learners Key，见下方配置，不会将两个产品的 Key 混用。

1. 在 https://dictionaryapi.com/register/index 注册，申请 **Collegiate Dictionary** Key，查看并确认当前授权条款。
2. 本地复制 `.env.example` 为 `.env.local`，填写 `MERRIAM_WEBSTER_API_KEY=你的Key`，重启 `npm run dev`（预览同样需要重启）。Vite 只在服务器读取该变量，不使用 `VITE_` 前缀。不要提交 `.env.local`。部署时在 Cloudflare Pages 对应生产/预览环境设置同名 **Secret**，重新部署；Wrangler 本地 Functions 使用未提交的 `.dev.vars` 设置同名变量。
3. 打开“数据与设置 → 默认音标与录音来源”，选择 Merriam-Webster；或在单词编辑器选择它。`/api/pronunciation?word=meditate&source=merriam-webster` 仅返回必要的读音数据；浏览器请求不包含 Key。没有 Key 返回 503 配置提示，凭据/网络失败不覆盖旧音标与录音。原中文、例句和 FSRS 状态保持不变。已实现读音适配；原 Key 实测属于 Learners，改为 learners 产品配置可成功返回 IPA 与录音；访问 Collegiate 被拒绝。内容接口现也读取该产品的一条简短释义及同词义例句，当前 Collegiate Key 已实测通过。
4. MW 音标与真人录音必须成对取自同一 `prs` 对象，见 [发音来源规则](pronunciation.md)。查询失败、无结果、只有建议或缺录音时仍允许手动添加，播放回退要明确显示来源。
5. API 响应 `no-store`，不保存完整 MW 响应/释义，音频默认仅在线播放。用户确认的少量简短释义/例句及读音用于本机个人学习；在导出授权明确前，备份剔除 MW 文字、修改后的摘录、相关译文/AI 衍生内容及音标录音，其他开放内容/复习历史正常导出。免费配额不代表公开再分发许可，发布前核对账户条款及署名要求。

若页面提示 `mw-auth-failed`，说明 Key 已被服务器读取，但 MW 拒绝该凭据或产品权限。MW 可能以 HTTP 200、纯文本 `Invalid API key. Not subscribed for this reference.` 返回此错误，因此 HTTP 200 不等于鉴权成功。登录 Developer Center，确认 Key 对应 **Collegiate Dictionary**（不是 Thesaurus / Learners 等其他产品），替换 `.env.local` 中的值并重启。不要将 Key 发到聊天、截图或提交仓库。网络/DNS 错误和配额错误会分别显示，不再统一显示为超时。

## Learners 英文解释与例句（可选第二个 Key）

若已有 Collegiate，不需要重新申请即可获取英文释义与词典例句。更推荐额外申请 **Learners Dictionary**：官方面向英语学习者，提供简单英文解释和大量用法例句。

在 `.env.local` 中保留主配置，并增加：

```dotenv
MERRIAM_WEBSTER_API_KEY=你的CollegiateKey
MERRIAM_WEBSTER_DICTIONARY=collegiate
MERRIAM_WEBSTER_LEARNERS_API_KEY=你的LearnersKey
```

重启 `npm run dev`（终端 Ctrl+C 后再启动）。不要将 Key 填入网页或加 `VITE_` 前缀。Cloudflare 对应环境增加同名 Secret 后重新部署。只拥有 Learners 时也可只用主配置，将 `MERRIAM_WEBSTER_DICTIONARY` 设为 `learners`。

解释/例句优先使用独立 Learners Key，缺此 Key 时使用主产品并提示当前来源。失败或无词条回退免费词典并提示，不阻止本地复习；不会因换用解释来源而把音标与另一套录音混配。现有词条不会批量重写：编辑已有词，点击“重新查词”并保存，FSRS 记录保留。

当前已检测到独立 Learners Key 变量非空；本轮实际请求因 DNS `ENOTFOUND` 失败，尚未确认该 Key 的真实鉴权或内容返回。适配器按官方文档结构编写并已做接口替身测试。详见 [内容来源](learning-content.md)。

## 离线录音配置

Wikimedia 录音下载无需 Key。`/api/audio-download` 先通过 Commons API 检查具体文件的开放许可、作者和 MP3 派生地址，然后返回二进制与署名；许可未知或网络失败时不写入本机。下载功能需要同源代理，纯静态 dist 不足以提供下载。JSON/API 响应 `no-store`，不缓存令牌。

MW 的免费查询 Key 与离线存储许可分别处理。只有取得适用于本应用的离线存储许可后，才在 `.env.local` / Cloudflare 服务器环境设置：

```dotenv
MERRIAM_WEBSTER_AUDIO_CACHE_LICENSED=true
```

本地重启 Vite，Cloudflare 修改对应环境后重新部署；不设置时默认为关闭。不需要将 API Key 暴露到前端，也不会因为开关而取得新的授权。目前没有配置此许可，MW 实际下载未作为已验证结果；开放来源已可使用。完整使用与限制见 [离线录音](offline-audio.md)。

## Cloudflare Pages

当前可作为 **Pages + Functions** 部署，尚不具备 PWA 或在线同步。部署不是本次执行过的动作。

1. 将源码推送到自己的 Git 仓库，在 Cloudflare → Workers & Pages → Create → Pages 中连接仓库。
2. 构建命令 `npm run build`，输出目录 `dist`，Node 版本设为 `26`，安装使用锁文件。
3. 在后续实现 Phase 2 时，为对应预览/生产环境设置两个公开 Supabase 变量，修改后重新构建，并在 Supabase 中设置正确回调域名。
4. Pages 的 SPA fallback 可将未知路径交给根 `index.html`。本项目不提供顶层 `404.html`；部署后实测直接打开 `/words` 和 `/study`。
5. 确保根目录 `functions/` 随源码发布，Pages 自动编译 `functions/api/dictionary.ts`；当前不需要 MW Key。安装当前稳定 Wrangler 后可在项目根目录运行 `npx wrangler pages dev dist` 联调。手动发布使用 `npx wrangler pages deploy dist --project-name <你的项目名>`，不要用仅上传静态文件的方式遗漏 Functions，也不要把 `/api/*` 重写成 HTML。
6. 使用默认 `*.pages.dev` 或自己的 HTTPS 域名。部署后实际测试 `/api/dictionary?word=meditate` 返回 JSON、直接打开详情路由、配套录音和 iPhone 输入。认证实现后再验证注册邮件、重置密码、两个账号隔离和登录保持。

## iPhone 主屏幕安装（第三阶段完成后）

必须先实现 Manifest、192/512 PNG 图标、Apple touch icon、独立窗口配置、资源 Service Worker 和更新确认流程。当前版本没有这些文件，不能宣称已提供离线 PWA。

届时用 Safari 打开生产 HTTPS 站点 → 分享 → 添加到主屏幕 → 添加。从图标启动，验证独立窗口登录、听写按钮用户手势、软键盘输入和横竖屏布局。

Service Worker 只缓存应用静态资源；排除认证、敏感令牌、私有 API 响应和版权音频。新版本就绪时让用户选择刷新，不在尚未保存的复习中强制刷新。真机 Safari、实际系统语音、主屏幕登录保持和离线启动必须分别验收。
