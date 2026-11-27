# 服务与部署配置

所有学习功能均需 Supabase 账号登录。先按 [云同步](cloud-sync.md) 配置账号和数据库，再按 [接口权限](ai-access.md) 配置服务端验证；MW / DeepSeek 可选，PWA 未实现。

## 本地快速查词

发现页的查词预览读取 `public/data/oxford-chinese/` 静态分片，使用系统语音，不调用在线词典或 AI。生成方法：先准备 `.local-data/macos-dictionaries/oxford-chinese.sqlite3`，再执行 `npm run dictionary:export`。生成数据需随 `public` 一起构建和部署；SQLite 本体无需上传。点击“收藏”后进入下述在线查询／补全流程。详见 [发现单词](oxford-discover.md)。

## 自动查词（需要登录）

`npm run dev` 和 `npm run preview` 均在同源 `/api/dictionary?word=meditate` 提供服务端代理，验证当前 Supabase 用户后才访问上游。无词典 Key 时英文词条发送给 Kaikki 与 Tatoeba；缺少中文释义和例句翻译时只调用已配置的 DeepSeek，见下节。不使用 MyMemory 或其他翻译服务。词典代理响应不缓存，查词接口不接收复习记录；进度保存到当前 Supabase 账号，退出后只显示登录页。

供应商不可用、网络受限或 DeepSeek 额度不足时，显示部分结果和明确提示，可以重试或手动添加。并非每个词都有音标、中文或例句。免费默认读音是 Wiktionary IPA + 配套美式录音，可独立切换为 MW；英文解释和例句是主要必填内容，暂缺时可明确选择待补全收藏。

生产须发布 `functions/api/dictionary.ts`、`functions/api/pronunciation.ts` 、`functions/api/audio-download.ts` 和 `functions/api/learning-content.ts`，不能仅托管 `dist`。本轮代码修改尚未重新部署。若面向公众开放，需另外配置请求限流/配额保护。

## DeepSeek 双语内容补全（可选）

1. 在 https://platform.deepseek.com/api_keys 创建自己的 API Key，并确认账号可调用 API。
2. 在已有 `.env.local` 填写 `DEEPSEEK_API_KEY=你的Key`，保留原 MW 配置。模型由 `DEEPSEEK_MODEL` 指定，默认 `deepseek-chat`。不要加 `VITE_` 前缀。按 [AI 权限配置](ai-access.md) 创建 Supabase 用户、关闭公开注册，补齐前端公开变量和 `AI_ALLOWED_EMAILS`；只有名单中的已确认邮箱登录后可使用 AI。
3. 终端 Ctrl+C 停止当前 Vite，再运行 `npm run dev`（预览同样需要重启）。在“数据与设置 → DeepSeek 内容补全”刷新配置状态；“已配置”只说明服务器读取到变量，不代表真实鉴权已成功。
4. 添加单词，查词后缺少内容会自动补全，或点击“DeepSeek 补全缺失内容”。失败显示配置/额度/网络提示，保留词典和个人输入。旧 MyMemory 译文可在编辑词条时点击“DeepSeek 重新翻译”后保存。真实调用取决于账号权限、额度、模型与网络，验证范围见 [验证记录](verification.md)。
5. Cloudflare Pages 对应生产/预览环境将 `DEEPSEEK_API_KEY` 设置为 Secret、`DEEPSEEK_MODEL` 设置为服务端变量，并增加 `SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY`、`AI_ALLOWED_EMAILS`，再重新部署。运行时变量与本地构建变量的区别见 [AI 权限配置](ai-access.md#2-cloudflare-增加三个服务端变量)。Wrangler 本地 Functions 使用未提交的 `.dev.vars`；不要在网页填写密钥。

请求只含当前单词及词义内容，不含复习历史。缓存、来源、兼容和模型接口说明见 [多词义与 DeepSeek](bilingual-learning.md)。

## Supabase 账号与同步（必需）

完整步骤、六份 migration 顺序、邮箱/回调配置、首次上传及故障排查见 [云同步配置](cloud-sync.md)。两个 `VITE_SUPABASE_*` 值是构建时的公开变量；填写后必须重新 `npm run build`，再使用 Wrangler 上传新 `dist`。Cloudflare 的 `SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY` 是所有接口必需的运行时配置，值与前端分别相同；`AI_ALLOWED_EMAILS` 额外限制 AI 使用者。未配置账号时不能进入学习页面。

## Merriam-Webster 音标与配套录音

支持三种匹配配置：`MERRIAM_WEBSTER_DICTIONARY=collegiate`（Collegiate、MW 标注，默认）、`learners`（Learners、IPA）、`sd3`（Intermediate Dictionary、MW 标注）。`MERRIAM_WEBSTER_API_KEY` 必须是该产品自己的 Key；同一账号的两个 Key 也不能混用。用户已有的 Learners Key 已实际请求成功，返回 `meditate` 的 IPA 和配套录音；它不能访问 collegiate 或 sd3。

若重新申请两个 API，建议 Collegiate Dictionary 作为 MW 标注的主要来源、Learners Dictionary 作为面向学习者的备用。发音使用主产品/Key；英文学习内容可用第二个 Learners Key，见下方配置，不会将两个产品的 Key 混用。

1. 在 https://dictionaryapi.com/register/index 注册，申请 **Collegiate Dictionary** Key，查看并确认当前授权条款。
2. 本地复制 `.env.example` 为 `.env.local`，填写 `MERRIAM_WEBSTER_API_KEY=你的Key`，重启 `npm run dev`（预览同样需要重启）。Vite 只在服务器读取该变量，不使用 `VITE_` 前缀。不要提交 `.env.local`。部署时在 Cloudflare Pages 对应生产/预览环境设置同名 **Secret**，重新部署；Wrangler 本地 Functions 使用未提交的 `.dev.vars` 设置同名变量。
3. 打开“数据与设置 → 默认音标与录音来源”，选择 Merriam-Webster；或在单词编辑器选择它。`/api/pronunciation?word=meditate&source=merriam-webster` 仅返回必要的读音数据；浏览器请求不包含 Key。没有 Key 返回 503 配置提示，凭据/网络失败不覆盖旧音标与录音。原中文、例句和 FSRS 状态保持不变。已实现读音适配；原 Key 实测属于 Learners，改为 learners 产品配置可成功返回 IPA 与录音；访问 Collegiate 被拒绝。内容接口现也读取该产品的一条简短释义及同词义例句，当前 Collegiate Key 已实测通过。
4. MW 音标与真人录音必须成对取自同一 `prs` 对象，见 [发音来源规则](pronunciation.md)。查询失败、无结果、只有建议或缺录音时仍允许手动添加，播放回退要明确显示来源。
5. API 响应 `no-store`，不保存完整 MW 原始响应，音频默认仅在线播放。用户确认的简短释义、例句及读音登录后保存到私人词库；个人 JSON 备份完整保留已保存的 MW、AI 及手动编辑内容、来源元数据和复习记录。勾选包含录音时也保存本设备已下载的 MP3，不在导出时发起新下载。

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

生产部署使用 Pages 项目 `word-forge` 的 `main` 分支。GitHub Actions 从项目根目录运行 Wrangler，同时发布构建好的 `dist/` 和 `functions/`。

### GitHub 自动部署

在首次推送前，打开 GitHub 仓库的 **Settings → Secrets and variables → Actions**，配置以下仓库级值。

| 类型 | 名称 | 值 |
| --- | --- | --- |
| Secret | `CLOUDFLARE_API_TOKEN` | 在 Cloudflare 创建 API Token，权限选 **Account → Cloudflare Pages → Edit**，账号范围选现有站点所在账号 |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 中该账号的 Account ID |
| Variable | `VITE_SUPABASE_URL` | 正式站点使用的 Supabase 项目 URL |
| Variable | `VITE_SUPABASE_PUBLISHABLE_KEY` | 同一项目的公开 publishable key 或 anon key |

后两个值可从本机已验证的生产构建配置中取得。Functions 使用的服务端变量和密钥继续由 Pages 项目的生产环境提供，详见 [账号与 API 配置](ai-access.md)。

推送到 GitHub 的 `main` 分支（包括合并 PR）即触发部署。仓库的 **Actions → Deploy WordForge** 会显示安装、单元测试、构建和上传结果。首次配置有误时，可在修正变量或密钥后重新运行失败的任务。发布完成后打开正式域名，检查登录页和直接访问 `/words` 的跳转，未登录请求 `/api/dictionary?word=meditate` 应返回 401。

手动发布可在项目根目录运行 `npm run build`，然后运行 `npx wrangler pages deploy dist --project-name word-forge --branch main`。

### 本地正常、Pages 上所有词典请求立即 502

检查是否仍部署旧版请求代码。Cloudflare Workers 不支持 `redirect: 'error'`，会在请求发出前抛出 TypeError；即使配置了正确 MW Key，也无法访问上游。当前服务端已改为 `manual` 并拒绝 3xx，不跟随重定向转发密钥；同样覆盖免费词典、录音、Supabase 验证和 DeepSeek。依据 [Cloudflare Request 文档](https://developers.cloudflare.com/workers/runtime-apis/request/#parameters) 实现，并在真实本地 workerd 运行时验证。此问题需要重新部署 Functions，修改 Key 或只刷新浏览器不能更新旧 Worker。

## iPhone 主屏幕安装（第三阶段完成后）

必须先实现 Manifest、192/512 PNG 图标、Apple touch icon、独立窗口配置、资源 Service Worker 和更新确认流程。当前版本没有这些文件，不能宣称已提供离线 PWA。

届时用 Safari 打开生产 HTTPS 站点 → 分享 → 添加到主屏幕 → 添加。从图标启动，验证独立窗口登录、听写按钮用户手势、软键盘输入和横竖屏布局。

Service Worker 只缓存应用静态资源；排除认证、敏感令牌、私有 API 响应和版权音频。新版本就绪时让用户选择刷新，不在尚未保存的复习中强制刷新。真机 Safari、实际系统语音、主屏幕登录保持和离线启动必须分别验收。
