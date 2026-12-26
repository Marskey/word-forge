# 管理员账号、接口与 AI 权限

所有学习页面均要求登录，未登录只能打开登录和重置密码页面；账号由管理员在 Supabase 创建。登录后回到原页面，退出会立即隐藏词库和导航，其他标签页同时锁定。旧本机词库保留供登录后迁移，退出后不能查看。

查词、发音、词典下载、AI 及其配置查询接口每次都向 Supabase 验证已确认邮箱的登录身份。AI 额外核对服务端邮箱名单，双语补全和 MW 参考音标使用相同规则。匿名、邮箱未确认、账号不在名单或权限配置缺失时，都不会调用 DeepSeek。已有缓存的服务端请求也必须通过验证。

以下后台操作需要项目管理员完成；本次代码修改没有替你更改 Supabase、Cloudflare 或发布线上版本。

## 1. 关闭公开注册并创建账号

1. 打开 Supabase 项目 → **Authentication → Sign In / Providers**，在用户注册设置中关闭 **Allow new users to sign up** 并保存。关闭 **Allow anonymous sign-ins**，保留 Email / Password 和 Confirm Email。关闭注册后，已有账号仍可登录，见 [官方设置说明](https://supabase.com/docs/guides/auth/general-configuration)。
2. 打开 **Authentication → Users → Add user → Create new user**，填写要使用的邮箱和初始密码。确认邮箱属于你或获准使用的人后，选择 **Auto Confirm User**。已有且已确认邮箱的账号直接沿用，无需重新创建。
3. 用户用这个邮箱和密码登录 WordForge，可在账号页修改密码。需要通过“忘记密码”收邮件时，按 [云同步配置](cloud-sync.md) 配好 SMTP 和回调地址。

Supabase 控制台的登录账号与 WordForge 的用户账号是两套账号；需要在该项目的 Authentication → Users 中创建后者。不要把 Supabase 管理员密码填进网站。移除网页注册入口只改变页面行为，后台关闭注册才会限制直接调用 Supabase 注册 API。

## 2. Cloudflare 增加三个服务端变量

打开 **Workers & Pages → word-forge → Settings → Variables and Secrets**，选择 **Production**，添加：

| 名称 | 填写内容 |
| --- | --- |
| `SUPABASE_URL` | 与本地 `VITE_SUPABASE_URL` 相同的项目 URL，例如 `https://项目ID.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | 与本地 `VITE_SUPABASE_PUBLISHABLE_KEY` 相同的公开 `sb_publishable_...` Key |
| `AI_ALLOWED_EMAILS` | 允许调用 AI 的完整邮箱，例如 `you@example.com`；多人用英文逗号分隔 |

名单按完整邮箱匹配，忽略大小写和每项两端空格，不支持域名或 `*` 通配符。漏填、填错或清空名单都会拒绝 AI 调用。`AI_ALLOWED_EMAILS` 可以设为 Secret，不能使用 `VITE_` 前缀。不要使用 `service_role` 或 `sb_secret_` Key。

前两项是所有接口必需的配置，未启用 AI 也要填写；`AI_ALLOWED_EMAILS` 只限制 AI。原有 `DEEPSEEK_API_KEY` 继续作为服务端 Secret，`DEEPSEEK_MODEL` 继续作为服务端变量。Preview 环境需要另行配置同一组变量。新增变量并重新部署后才会生效，参见 [Cloudflare Functions 环境变量](https://developers.cloudflare.com/pages/functions/bindings/#environment-variables)。

## 3. 本地配置与重新部署

你使用本地构建后通过 Wrangler 上传：前端两个公开变量仍填在本机 `.env.local`，构建时写入 `dist`。Cloudflare 上的三个运行时变量用于服务端验证，不能代替前端构建变量。

本地开发需要在已有 `.env.local` 中保留原配置，并补齐：

```dotenv
VITE_SUPABASE_URL=https://你的项目ID.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_你的公开Key
AI_ALLOWED_EMAILS=你的登录邮箱
```

Vite 开发和预览服务默认复用这两个公开值验证接口登录，不必在本地重复填写 `SUPABASE_URL` 和 `SUPABASE_PUBLISHABLE_KEY`。如果显式设置了这两个服务端值，必须与前端指向同一个项目。修改本地变量后重启 `npm run dev`。

完成 Cloudflare 变量设置和本地前端变量后，在项目目录执行：

```sh
npm run build
npx wrangler pages deploy dist --project-name word-forge --branch main
```

打开 Pages 控制台中显示的生产站点。不要用旧的数字部署地址查看新版；完整云同步仍需先执行 [数据库 migration](cloud-sync.md#1-创建项目和数据库)。本功能不需要额外 SQL。

## 验收与排查

- 未登录访问首页、词库、详情、复习和设置，均应进入登录页，导航和学习内容不显示。登录后恢复原目标页，退出后浏览器后退也不能重新打开学习页面。
- 未携带有效登录令牌直接请求 `/api/dictionary`、`/api/pronunciation`、`/dictionary/manifest.json`、`/api/learning-content`（含 capabilities 查询），均返回 401，不访问上游。
- 名单中的已确认账号登录后可以调用；未在名单中的账号收到“当前账号没有 AI 使用权限”。只在 Supabase 创建用户不会自动赋予 AI 权限。
- 删除名单中的邮箱并重新部署后，该账号后续 AI 请求会被拒绝。其他账号不会复用它的浏览器 AI 缓存。
- 提示“AI 访问权限尚未配置”：检查 Cloudflare 的三个服务端变量及部署环境。页面仍显示账号未配置：检查本地两个 `VITE_` 变量并重新构建上传。
- 登录失效返回 401，邮箱未确认、匿名账号或 AI 无权限返回 403，配置或验证服务不可用返回 503。验证服务故障时拒绝请求，不回退到匿名调用。

名单限制谁可以调用 AI；当前没有实现每日次数或费用上限。浏览器保留的该账号已有生成文本仍可读取，不代表获得新的生成权限。后台身份验证采用 [`auth.getUser(jwt)`](https://supabase.com/docs/reference/javascript/auth-getuser)，不信任浏览器传入的邮箱或自行解码的 JWT 内容。
