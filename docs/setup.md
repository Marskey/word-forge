# 服务与部署配置

首次使用需按 [云同步](cloud-sync.md) 配置账号及服务端验证。

## 本地快速查词

在项目根目录运行以下命令，参数也可以直接指向 `dictionary.sqlite`。导出只依赖 Python 3 标准库，源库以只读方式打开。

```sh
npm run dictionary:export -- "$HOME/Downloads/Merriam-Webster-Android-5.7.0"
```

开发服务默认从 `.local-data/merriam-webster/` 读取数据。该目录已忽略，不进入 Git、`public` 或 `dist`。预览和正式版默认从 GitHub 下载。在 HTTPS 或 localhost 登录后，打开“数据与设置 → Merriam-Webster → 下载词典”。未下载时按需获取。下载完成后，当前浏览器可在已加载页面离线点词。词库保存在本站 IndexedDB，同一浏览器配置下各账号共用，不含私人学习记录。浏览器清理网站数据后需要重新下载。

### 补充中文释义

批量翻译使用 `SUB2API_API_KEY_4_MINUET` 环境变量，通过内网 `http://10.0.0.61:9090/v1/chat/completions` 调用 `gpt-6-luna`。只在可信网络中运行，确认有权将词典内容交给该服务处理。请勿将密钥写入前端或提交到 Git。

```sh
source_db="$HOME/Downloads/Merriam-Webster-Android-5.7.0/dictionary.sqlite"
npm run dictionary:translate -- "$source_db" --status
npm run dictionary:translate -- "$source_db" --workers 8
npm run dictionary:export -- "$source_db" --translations .local-data/mw-zh.sqlite
```

默认翻译 Collegiate 主词典的释义。每批发送词头、词性、英文释义及一条可用的例句作为上下文。例句保留英文。加 `--limit 128` 可先试译 128 条，`--section thesaurus` 可另行翻译同义词词典。`--status` 只在本地检查缺译数。中断后重跑同一翻译命令即可续传，避免同时启动多个翻译进程。接口返回的 Token 数按已保存批次累计，超时等未返回用量的请求不计入统计。

独立的 `.local-data/mw-zh.sqlite` 保存译文和对应原文。导出时仅为编号、词头、词性和英文释义都匹配的义项添加中文。原始数据库不变，省略 `--translations` 会导出纯英文包。已安装纯英文包的设备在联网时按需读取双语分片，可在设置中点击“更新词典”用于离线查词。查词时无需调用翻译服务，本地词库不改写已收藏的单词。

### GitHub 词典下载

1. 公开仓库里的词典文件可以匿名下载。确认有权公开分发这些内容，Android 数据提取结果不附带再分发授权。
2. 清单和压缩分片保留在 GitHub 的 `public/dictionary/`。构建排除此目录，部署前检查 `dist/dictionary` 不存在。Cloudflare Pages 只分发应用及其他静态资源。
3. GitHub Actions 用 `VITE_DICTIONARY_BASE_URL` 指向本次提交的 `https://raw.githubusercontent.com/<owner>/<repo>/<commit>/public/dictionary`。手动构建默认使用 Marskey/word-forge 的 main 分支。浏览器匿名请求清单和分片，不发送登录令牌。GitHub 不可用时可稍后继续下载，已下载的分片仍保留在本地。
4. 更新时将 `manifest.json` 及其引用的全部 `.gz` 文件一起提交。客户端下载后按 SHA-256 校验每个分片，完整下载后才切换清单。原站点的 IndexedDB 缓存键保持不变。

## 自动查词（需要登录）

单词编辑和收藏优先使用本地双语词库。没有可用释义时，联网可回退到在线词典，离线可手动填写。已保存的中文释义、例句及译文仍然可用。

## Supabase 账号与同步（必需）

完整步骤、六份 migration 顺序、邮箱/回调配置、首次上传及故障排查见 [云同步配置](cloud-sync.md)。两个 `VITE_SUPABASE_*` 值是构建时的公开变量；填写后必须重新 `npm run build`，再使用 Wrangler 上传新 `dist`。Cloudflare 的 `SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY` 是所有接口必需的运行时配置，值与前端分别相同；`AI_ALLOWED_EMAILS` 额外限制 AI 使用者。未配置账号时不能进入学习页面。

## Merriam-Webster 音标与配套录音

支持三种匹配配置：`MERRIAM_WEBSTER_DICTIONARY=collegiate`（Collegiate、MW 标注，默认）、`learners`（Learners、IPA）、`sd3`（Intermediate Dictionary、MW 标注）。`MERRIAM_WEBSTER_API_KEY` 必须是该产品自己的 Key；同一账号的两个 Key 也不能混用。用户已有的 Learners Key 已实际请求成功，返回 `meditate` 的 IPA 和配套录音；它不能访问 collegiate 或 sd3。

若重新申请两个 API，建议 Collegiate Dictionary 作为 MW 标注的主要来源、Learners Dictionary 作为面向学习者的备用。发音使用主产品/Key；英文学习内容可用第二个 Learners Key，见下方配置，不会将两个产品的 Key 混用。

1. 在 https://dictionaryapi.com/register/index 注册，申请 **Collegiate Dictionary** Key，查看并确认当前授权条款。
2. 本地复制 `.env.example` 为 `.env.local`，填写 `MERRIAM_WEBSTER_API_KEY=你的Key`，重启 `npm run dev`（预览同样需要重启）。Vite 只在服务器读取该变量，不使用 `VITE_` 前缀。不要提交 `.env.local`。部署时在 Cloudflare Pages 对应生产/预览环境设置同名 **Secret**，重新部署；Wrangler 本地 Functions 使用未提交的 `.dev.vars` 设置同名变量。
3. 打开“数据与设置 → 默认音标与录音来源”，选择 Merriam-Webster；或在单词编辑器选择它。`/api/pronunciation?word=meditate&source=merriam-webster` 仅返回必要的读音数据；浏览器请求不包含 Key。没有 Key 返回 503 配置提示，凭据/网络失败不覆盖旧音标与录音。原中文、例句和 FSRS 状态保持不变。已实现读音适配；原 Key 实测属于 Learners，改为 learners 产品配置可成功返回 IPA 与录音；访问 Collegiate 被拒绝。内容接口现也读取该产品的一条简短释义及同词义例句，当前 Collegiate Key 已实测通过。
4. MW 音标与真人录音必须成对取自同一 `prs` 对象，见 [发音来源规则](pronunciation.md)。查询失败、无结果、只有建议或缺录音时仍允许手动添加，播放回退要明确显示来源。
5. API 响应 `no-store`，不保存完整 MW 原始响应，音频默认仅在线播放。用户确认的简短释义、例句及读音登录后保存到私人词库；个人 JSON 备份完整保留已保存的 MW、AI 及手动编辑内容、来源元数据和复习记录。备份保留录音链接。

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

## 录音播放

浏览器直接从录音来源加载文件，按 HTTP 规则缓存。无需下载代理或录音存储配置。详见 [发音规则](pronunciation.md)。

## 给外部 AI 的单词草稿链接

在添加或编辑单词时输入词头，点击「复制 AI 接口地址」，保持编辑窗口打开。把链接交给可信且能发送 HTTP 请求的 AI，请它先 GET 链接，再按响应中的格式 POST 到同一地址。留空词头时要另行告诉 AI 目标单词。外部服务无法访问你电脑上的 localhost，云端 AI 需要使用部署后的 HTTPS 站点。

链接包含一次性随机 token，创建后 10 分钟内有效。拿到链接的人可查看目标词头、提交一份草稿。不要在日志或聊天群中公开链接。接口不提供词库、复习记录或已填表单内容。页面每隔几秒获取结果，按词义顺序填空，保留已有字段。检查词义与例句的对应关系后再保存。可点击「撤销链接」停止等待，关闭编辑器或更换单词也会尝试撤销。

本地 Vite 开发和预览使用进程内临时存储，重启服务会使链接失效。Cloudflare Pages 上线前在现有 Supabase 项目执行 [草稿迁移](../supabase/migrations/202612280001_ai_word_drafts.sql)，沿用服务端 `SUPABASE_URL` 和 `SUPABASE_PUBLISHABLE_KEY`。应用回收已收到的草稿，后续创建链接时清理过期记录。

下面的例子假设 `WORD_DRAFT_URL` 是为 patch 生成的链接。JSON 请求体上限为 32 KiB，字段错误可修正后重试。提交成功返回 `{"submitted":true}`，已使用、过期、撤销或词头不匹配会返回 HTTP 410。

```sh
curl -fsS "$WORD_DRAFT_URL"
curl -fsS "$WORD_DRAFT_URL" -H 'Content-Type: application/json' \
  --data '{"lemma":"patch","partOfSpeech":"noun","definition":"A small software update.","meaningZh":"软件补丁","exampleText":"We tested the patch.","exampleTranslation":"我们测试了补丁。"}'
```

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

检查是否仍部署旧版请求代码。Cloudflare Workers 不支持 `redirect: 'error'`，会在请求发出前抛出 TypeError；即使配置了正确 MW Key，也无法访问上游。当前服务端已改为 `manual` 并拒绝 3xx，不跟随重定向转发密钥；同样覆盖免费词典、录音、Supabase 验证和 。依据 [Cloudflare Request 文档](https://developers.cloudflare.com/workers/runtime-apis/request/#parameters) 实现，并在真实本地 workerd 运行时验证。此问题需要重新部署 Functions，修改 Key 或只刷新浏览器不能更新旧 Worker。

## 离线使用

运行 `npm run build` 后用 `npm run preview` 访问生产构建，或部署到 HTTPS 网站。开发服务器不注册 Service Worker。首次联网打开页面时，浏览器缓存网页、所有页面的脚本和样式、Oxford 词表及例句。先登录并完成云端同步，再到设置里下载 Merriam-Webster 词典。请使用相同浏览器、域名和端口重开。

离线新词、编辑和复习会写入当前账号的 IndexedDB。联网后打开网页即可按顺序同步。新词开始上传前可以离线删除，相关编辑和复习记录会一并移除。已开始上传或已同步的单词需联网完成同步后再删除。云端发生并发修改时会显示本机和云端内容，由你选择保留哪一方，未处理的其他记录继续留在队列中。请在清除站点数据前导出备份。退出账号后需联网重新登录。归档和批量导入仅在线可用。真人发音需要网络，系统语音取决于设备安装的语音包。

`npm run test:offline` 使用独立构建、模拟账号和云端验证断网刷新及重连。更新应用后，关闭原有页面并重新打开以启用新版本。
