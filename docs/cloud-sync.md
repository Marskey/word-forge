# 云同步配置

所有学习功能和服务端接口均要求管理员创建的邮箱账号登录，不提供公开注册或匿名本机模式。支持保持会话、退出和重置密码；未配置 Supabase 时只显示账号服务未配置提示。创建项目并完成以下步骤后可登录使用，服务端及 AI 权限配置见 [账号与 AI 权限](ai-access.md)。

## 1. 创建项目和数据库

在 [Supabase Dashboard](https://supabase.com/dashboard) 创建项目，等待数据库就绪。打开 SQL Editor，按顺序执行以下文件的**完整内容**，每份只执行一次：

1. [202611050001_initial_schema.sql](../supabase/migrations/202611050001_initial_schema.sql)
2. [202611050002_open_dictionary_metadata.sql](../supabase/migrations/202611050002_open_dictionary_metadata.sql)
3. [202611060001_word_senses.sql](../supabase/migrations/202611060001_word_senses.sql)
4. [202611060002_word_forms.sql](../supabase/migrations/202611060002_word_forms.sql)
5. [202611070001_cloud_sync.sql](../supabase/migrations/202611070001_cloud_sync.sql)
6. [202611100001_unlimited_word_senses.sql](../supabase/migrations/202611100001_unlimited_word_senses.sql)

新项目也可在项目终端先合并文件，再把生成文件的全文复制进 SQL Editor 执行：

```sh
cat supabase/migrations/*.sql > /tmp/wordforge-cloud-setup.sql
```

已有这四份旧 migration 的数据库继续执行第五、六份；已完成前五份的数据库只执行第六份。第六份取消每词的词义数量上限，不重写已有词条或复习记录。不要重复执行初始化，也不要把 `supabase/tests/bootstrap.sql` 或其他测试 SQL 用于线上项目。

第五份 migration 增加词库读取、单词与三张卡片原子创建、编辑冲突检查、归档、删除和首次历史导入。所有接口验证当前账号；三张表通过 RLS 隔离读取，客户端不能直接改卡片或复习事件。

## 2. 配置邮箱与回调地址

在 Authentication → Sign In / Providers 启用 Email / Password，**关闭 Allow new users to sign up 和 Allow anonymous sign-ins**，保留 Confirm Email。密码至少 8 位。在 Authentication → Users → Add user → Create new user 中手动创建邮箱和初始密码；核实邮箱归属后勾选 Auto Confirm User，已有确认账号可直接沿用。详细步骤见 [账号与 AI 权限](ai-access.md#1-关闭公开注册并创建账号)。

普通用户收取重置邮件需要配置 Custom SMTP；Supabase 内置邮件只面向项目组织成员，并有较低的发送限额，见 [官方 SMTP 说明](https://supabase.com/docs/guides/auth/auth-smtp)。

在 Authentication → URL Configuration 设置：

- **Site URL**：填写生产站点的 HTTPS 地址。下文以 `https://app.example.com` 为例。
- **Redirect URLs**：加入下列地址。

```text
https://app.example.com/account
https://app.example.com/account?reset=1
http://localhost:5173/account
http://localhost:5173/account?reset=1
```

若使用自定义域名或 `127.0.0.1` 开发地址，按实际地址补充对应的 `/account` 和 `/account?reset=1`。生产使用固定域名，避免每次打开不同数字的部署预览地址。Supabase 需要允许应用传入的回调地址，见 [官方回调配置](https://supabase.com/docs/guides/auth/redirect-urls)。默认确认/重置邮件模板保留 `{{ .ConfirmationURL }}`，让 Supabase 完成验证再回到应用。

应用使用 PKCE：请在发起重置的同一浏览器、同一站点地址打开邮件链接。换浏览器时需要在原浏览器重新申请链接。会话保存在当前浏览器；退出只退出本设备，其他设备保持登录。参见 [官方 PKCE 说明](https://supabase.com/docs/guides/auth/sessions/pkce-flow)。

## 3. 填写两个公开变量

从项目 Connect / API Keys 取得 Project URL 和 **publishable key**，在项目已有的 `.env.local` 增加以下两行，保留原来的词典和 DeepSeek 配置：

```dotenv
VITE_SUPABASE_URL=https://你的项目ID.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_你的公开Key
```

也兼容旧项目的 `anon` JWT。不要使用 `service_role` 或 `sb_secret_` Key；构建会拒绝它们。公开 Key 配合用户登录令牌及 RLS 访问本人数据，见 [官方 API Key 说明](https://supabase.com/docs/guides/api/api-keys)。

本地重启 `npm run dev`。打开“数据与设置 → 账号与同步”，应出现“登录”，页面提示账号由管理员创建。

## 4. 重新构建并部署

`VITE_` 变量在**构建时**写入前端。你目前使用 Wrangler 上传本地 `dist`，所以必须先在本机填写变量，再重新构建：

```sh
npm ci
npm run build
npx wrangler pages deploy dist --project-name word-forge --branch main
```

每条命令单独执行，不附加字面量 `\n`。有未提交文件时的 Wrangler 警告与构建是否更新无关。部署后打开 Pages 控制台中显示的生产站点，刷新后检查账号入口。若生产分支配置为其他名称，需要让它与命令中的 `main` 一致。

仅在 Cloudflare Functions 的运行时环境中增加公开变量，然后上传旧 `dist`，不会启用前端同步。若改用 Cloudflare Git 自动构建，则在 Pages 的对应构建环境中设置上述两个变量，并触发重新构建。原 MW / DeepSeek 私有 Key 继续只配置为服务端 Secret。

所有接口均需在 Cloudflare 配置服务端 `SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY`，前两个值与前端公开变量相同，但必须分别提供给 Functions；AI 额外需要 `AI_ALLOWED_EMAILS`。按 [接口权限配置](ai-access.md#2-cloudflare-增加三个服务端变量) 设置后再部署。缺少服务端项目配置会阻止查词、发音、录音下载和 AI。

## 5. 上传原有词库

1. 如果旧版本仍可打开，在有原数据的浏览器地址先导出 JSON 备份；新版的导入导出入口需要登录，旧本机数据仍保留供后续上传。
2. 使用管理员在 Authentication → Users 创建的账号登录。
3. 在“账号与同步 → 上传本机词库”确认显示的邮箱，勾选“上传到 …”，点击“确认上传本机词库”。
4. 在另一台设备打开同一站点并登录同一账号，点击“立即同步”。

本机词库不会自动归入任何账号。上传会一同保留三个能力的完整 FSRS 状态、待复习时间、复习次数、历史以及归档状态，并重新分配关联 ID。云端已有的规范化拼写保留云端内容和进度，重复上传不会叠加历史。本机原数据继续保留供登录后迁移，退出后不能通过页面查看。

若旧数据在 `localhost`、新站点在 `pages.dev`，两个地址的浏览器存储互不相通。可以在配置后的本地站点登录并上传，或将旧地址导出的 JSON 在新站点登录后导入。JSON 恢复和批量导词都会写入当前登录的云端账号。

## 同步范围与使用方式

| 数据 | 处理方式 |
| --- | --- |
| 单词、词义、例句、音标、标签与来源 | 同步到当前账号的私人词库 |
| 三种能力的 FSRS 状态、下次到期、复习历史 | 同步，保存成功后才进入下一题 |
| 归档、恢复、永久删除 | 同步；永久删除级联删除该词卡片及历史 |
| 配套录音链接和署名 | 同步，各设备按需播放、下载 |
| 下载的 MP3 | 按设备及账号保存在本机，不上传音频文件 |
| 显示/播放偏好、AI 请求缓存 | 按设备保存 |

保存使用云端事务；登录、重新聚焦、网络恢复和可见页面每 30 秒会重新读取，也可手动同步。另一台设备的变化在下次读取后显示。当前轮复习固定卡片版本，遇到其他设备已提交的进度会拒绝旧提交，重新开始本轮即可。相同复习事件在网络失败后重试不会重复记录。

登录后的修改和复习需要联网。断网可查看当前已登录账号最近同步的本机副本，不排队保存；退出后立即返回登录页，其他标签页也会锁定，浏览器后退不能重新打开学习页面。当前没有 Service Worker，不能保证断网首次打开或刷新。账号词库缓存、录音缓存和学习页面按账号隔离，退出不会把前一个账号的数据带入下一个账号。

这是同一账号的私人同步；JSON 备份完整保留当前已保存的词条内容、来源及复习记录，可选包含本设备已下载的录音。不会同步未收藏的完整词典文章或向 AI 服务发送复习历史。

## 配置后的验收

用两个浏览器登录同一账号，验证新增/编辑词条、复习后的下次时间、历史、归档与删除一致；再换另一个账号，确认看不到前一个账号的数据。分别测试管理员创建账号、忘记密码、刷新后保持登录，以及退出后所有标签页回到登录页、无法浏览词库。确认公开注册已关闭，AI 仅允许服务端名单中的已确认邮箱。

代码已通过受控 Auth/API 浏览器场景与真实 PostgreSQL 权限/事务测试。由于尚未创建 Supabase 项目，本轮没有执行真实邮件、托管 Auth / PostgREST 或线上账号联调。常见问题：

- 账号入口仍显示“未配置”：检查构建时两个公开变量，重新 build 后再上传 `dist`。
- 提示接口未部署：检查六份 migration 是否全部执行，稍后点击“立即同步”。
- 收不到邮件：检查 Custom SMTP、收件地址、发送限额和垃圾邮件；邮件链接在原浏览器打开。
- 旧设备保存冲突：同步后重新打开编辑器或开始复习，保留云端已确认进度。
