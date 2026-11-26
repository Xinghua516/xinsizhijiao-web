# PostgreSQL 迁移与运维

本文记录 2026-11-26 对 PostgreSQL 运行时、迁移验收边界及生产启动保护的复核。当前项目运行时只使用 PostgreSQL；SQLite 已不再作为应用数据库。

## 当前状态

- 本机 PostgreSQL **18.7**；项目数据库 `xinsizhijiao`，应用角色 `xszj_app`。本地业务库已应用迁移 `001`–`036`，迁移前后只读预检无跨租户、课程归属或外键异常；283 项全量回归与数据库冒烟通过。`015` 为关联表补齐租户键与复合外键，`016` 进一步约束课程/班级/教学组/课次/研学路线/媒体发布的课程归属，并为知识来源建立按类型区分的外键；`017` 将提醒任务改为时间戳计划与带租约的多进程并发领取，`018` 为业务版本历史加入租户内修订号唯一约束，`019` 为登录/验证码增加多实例共享的持久化限流，`020` 将账号类型回填至用户本体并停用验证码注册表，`021` 归档历史多角色分配、将兼容角色规范为单值并加上数据库级唯一/复合外键约束，`022` 约束课程成员、班级/考试学生档案及补学/研学/考勤/成绩记录必须引用对应账号类型；`023`–`026` 补齐密码重置、学生激活、每日要闻和研学草稿发布，`027`–`031` 补齐 canonical 学号、研学幂等、成绩批次解析、新闻阅读幂等和通知 seq/SSE；`032` 为可选 RLS 策略，`033`–`036` 分别完成提醒文案规范化、真实课堂签到、学院实体和会话活跃度/设备信息。`032` 策略已安装但 RLS 尚未启用。验证只针对隔离 QA 数据和本地演示库，未触碰生产业务数据，不能宣称生产迁移验收通过。生产环境须另行配置强随机 `SESSION_SECRET`；通过反向代理部署时还需在入口实施真实客户端 IP 限流（应用不信任 `X-Forwarded-For`）。公开注册是按需求关闭，并非邮件验证码未配置导致不可用；所有账号须由管理员发放。
- 连接凭据保存在被 Git 忽略的本地 `.env`；应用使用独立角色，不使用 PostgreSQL 超级用户。
- 历史 SQLite → PostgreSQL 导入记录称曾逐表比较行数与规范化完整行 SHA-256；报告见 `postgresql-migration-report.json`。该报告早于 `010`–`019`，当前版本尚未重新执行全量行数/哈希/关系核验，不能据此宣称数据迁移完整。
- Node.js 后端数据库访问已异步化，使用 `pg` 连接池（默认最大 20 个连接），事务中的查询通过异步上下文绑定到同一 PostgreSQL 连接。迁移执行使用 PostgreSQL advisory transaction lock，避免多个实例同时应用同一迁移。

## 配置与启动

生产容器使用 `Dockerfile` 与 `compose.yaml`，数据库和 S3 由外部服务提供。入口每次先执行 `npm run db:migrate`，首次管理员引导通过临时环境变量完成；容器以非 root 用户运行，根文件系统只读，知识资源根通过共享持久目录挂载。详细命令见 [README](../README.md#生产容器部署)。本机没有 Docker，容器文件仅通过 `scripts/check-container.mjs` 静态检查，尚未进行镜像构建或运行验收。

1. 安装 Node.js 20.11+ 与 PostgreSQL；项目当前在 PostgreSQL 18.7 上验证。
2. 执行 `npm install`。
3. 复制 `.env.example` 为 `.env`，设置 `DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_USER` 和 `DB_PASSWORD`。应用角色不应使用 `postgres` 超级用户；不要提交 `.env`。
4. 开发环境执行 `npm run db:migrate`，然后 `npm run dev`。生产数据库 TLS 默认 `verify-full`；如使用私有 CA，设置 `DB_SSL_CA_FILE`。只有显式设置 `DB_SSL_MODE=require` 才会关闭证书校验，不建议使用。

开发首次启动会执行迁移和演示种子。生产首次部署须先 `npm run db:migrate`，再通过一次性 `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD` 运行 `npm run db:bootstrap-admin`。生产服务启动只校验迁移齐备和正式管理员存在，绝不在启动路径执行迁移或演示数据种子。生产环境禁止 `db:seed` 与 `db:reset`。

## 运维命令

```bash
npm run db:migrate                 # 安全地应用未执行迁移
npm run db:seed                    # 仅开发：幂等写入演示种子
npm run db:reset                   # 仅开发：明确确认后重置演示租户
npm run db:bootstrap-admin         # 仅生产首次初始化：创建不含演示账号的正式管理员
npm run db:status                  # PostgreSQL 版本、迁移版本和核心表行数
npm run db:preflight               # 只读迁移前检查：跨租户引用、课程错配和遗留数据
npm run db:smoke                   # 只读关键业务及 50 路并发查询冒烟
npm run db:benchmark:questions     # 临时表上的问答查询计划基准
npm run db:backup                  # pg_dump 明文 SQL 备份到项目根目录 backups/
npm run db:backup:full             # 数据库、知识元数据/引用原件和本地媒体的完整快照
npm run db:restore -- --yes --file backups/yyyyMMdd-HHmmss.sql # 显式确认并恢复
npm run db:restore:full -- --yes --file backups/yyyyMMdd-HHmmss-full.tar.gz # 完整恢复
npm test                           # PostgreSQL 隔离 schema 上的后端回归测试
node --test tests/ops-mail.test.mjs # 不依赖本机 pg_dump/psql 的邮件、指标与脚本 mock 测试
npm run check                      # 静态资源、运行资源与 JavaScript 检查
```

`db:preflight` 在 PostgreSQL READ ONLY 事务中运行，不迁移、不种子、不改数据；发现需人工修复的归属异常时返回非零。`db:smoke` 只执行查询，不修改导入的业务数据。基准脚本在事务内使用临时表，不会写入正式表。

## 健康、就绪与管理员指标

- `GET /api/health` 是存活检查，不查询数据库。返回 `status/service/time/uptimeSeconds`、连接池 `total/idle/waiting/max`、进程内 API `requests.total/errors/averageMs`，以及 `notifications.status/reconnectAttempt/connectedAt/channel/pollFallbackMs`。这些计数不是多实例聚合指标，也不能替代 Prometheus/日志监控。
- `GET /api/ready` 执行数据库查询并核对 `schema_migrations`：数据库不可用、表缺失、待迁移或未知迁移返回 HTTP 503、`code:"NOT_READY"`；成功返回 `status:"ready"`、`database:"postgresql"` 和迁移版本列表。错误响应不包含连接串或数据库驱动详情。
- 管理员会话访问 `GET /api/admin/ops`。通知任务和课前汇总按当前 `tenantId` 统计，AI 错误与审计记录也限定当前租户；只返回数量，不返回 `last_error`、AI 错误正文、提示词、密钥或审计详情。`notifications.streams` 额外返回当前 SSE 连接数、单实例上限和单用户上限。
- 每个应用实例额外使用一个 PostgreSQL 连接监听 `xszj_notifications`。通知与 `pg_notify` 在同一事务提交，实例按租户/用户/通知 ID 读取完整记录并推送 SSE；监听断开自动重连，通知表 seq 的 2 秒轮询作为兜底。多实例部署须为该监听连接计入总连接预算，并在反向代理关闭 SSE 缓冲。

## 备份与恢复

备份脚本读取与应用程序相同的 `DATABASE_URL` 或 `DB_*` 配置，使用 PostgreSQL 客户端 `pg_dump`（需提前安装并加入 PATH）：

1. 通过应用连接查询 `current_user` 与 `pg_roles.rolsuper`，打印目标数据库和角色；超级用户会给出最小权限角色警告。
2. 在项目根目录 `backups/` 生成本地时间戳命名的 `yyyyMMdd-HHmmss.sql`，参数为 plain format、`--no-owner`、`--no-privileges`。
3. `pg_dump` 失败或输出为空时删除半成品并以非零退出；同秒重名不会覆盖已有备份。

恢复脚本必须同时显式提供 `--yes` 和 `--file`，拒绝未知参数、重复文件参数、不存在文件、目录和空文件。它先用 `psql` 读取 `current_database()` / `current_user`，配置库与实际库不一致立即取消；确认后使用 `ON_ERROR_STOP=1` 与 `--single-transaction` 执行。任一步失败都会阻止后续恢复并以非零退出。

**恢复边界：**plain dump 默认恢复到已存在的目标库，会覆盖对应对象，但不会自动清除目标库中的无关对象，因此不等价于干净克隆，也不保证跨版本兼容。只能对已备份、隔离且明确授权的目标执行。`db:backup:full` 额外生成 `tar.gz` 与 `.sha256`，本地驱动纳入 `MEDIA_LOCAL_DIR`、`UPLOAD_DIR`、知识目录/索引及目录引用原件；清单记录迁移版本、知识 generation 和每个文件的大小/SHA-256。恢复先校验归档类型、路径、侧车哈希和清单，再原子替换文件；数据库恢复失败会回滚文件，覆盖已有文件必须显式添加 `--replace-files`。

生产 S3 对象不包含在本地归档中。需先使用对象存储快照工具生成 JSON 清单并通过 `--s3-snapshot-manifest` 传入，脚本校验数据库引用的 ready 对象 key、大小和可用校验值；恢复时先还原对象快照，再添加 `--external-objects-ready`。归档内会保留外部快照清单，但不会伪造 S3 对象已恢复。生产方仍需配置异地存储、加密、保留期、访问控制、定期恢复演练和告警；仓库脚本与隔离回归通过不代表生产备份已经完成。

S3 快照清单最小格式：

```json
{
  "bucket": "private-media-bucket",
  "createdAt": "2026-11-27T03:00:00.000Z",
  "objects": [
    { "key": "demo/2026/11/file.pdf", "sizeBytes": 12345, "sha256": "64位十六进制校验值" }
  ]
}
```

**本机隔离演练记录（2026-11-26）：**使用 PostgreSQL 18 `initdb` 在独立临时目录和端口启动集群，创建全新目标库，以 `psql --single-transaction -v ON_ERROR_STOP=1` 恢复最新 `pg_dump`。恢复后为 77 张 public 表、25 条迁移，租户/用户/课程/考勤记录/知识片段/新闻数量与主库一致，`db:preflight` 无异常。演练结束后临时集群已停止并删除，未修改业务主库。该记录证明本机 plain SQL 备份可恢复，不等于生产异地备份、媒体/原件一致快照或定期灾难恢复验收。

## HTTP 压测

在获得授权的测试环境执行，不对生产或有真实用户数据的系统运行：

```bash
BASE_URL=http://127.0.0.1:4173 EMAIL=teacher@example.edu.cn PASSWORD="$LOAD_TEST_PASSWORD" TENANT_ID=demo CONCURRENCY=50 LOGIN_CONCURRENCY=10 DURATION_SECONDS=30 npm run load:test
```

账号密码必须显式从环境或 secret manager 注入，脚本不内置密码。脚本先按 `LOGIN_CONCURRENCY` 建立会话池，再由 `CONCURRENCY` 个请求 worker 共享会话并轮询 `/api/bootstrap` 与 `/api/dashboard`；统计包含登录请求，输出 RPS、P50/P95/P99、错误率、请求分布和取消计数，不输出密码、Cookie 或响应正文。`CONCURRENCY` 和 `LOGIN_CONCURRENCY` 为 1–1000 的整数，登录并发默认等于请求并发且不会超过请求并发；`DURATION_SECONDS` 为 1–86400。Ctrl+C / SIGTERM 会取消进行中请求、打印汇总并以 130/143 退出。脚本读取项目 `.env`，部署环境变量可覆盖。

## 并发与生产边界

连接池上限 20 是单进程默认值，不代表生产容量验收。本机已取得 50/100/200 请求并发、30 秒的 bootstrap/dashboard 基线，均无请求失败；50 并发 P95 为 1461.65 ms，200 并发 P95 为 5923.01 ms。请求级数据库上下文上线后，又在独立 schema 临时服务上复测 50 并发：2376 请求、0 错误、RPS 77.53、P50 590.22 ms、P95 1016.55 ms、P99 1139.23 ms，未出现容量回退；临时 schema 已删除。多进程部署要按总连接预算配置连接池或 PgBouncer，并进行接近目标流量和写入比例的 HTTP 压测。核心业务关联表已使用租户复合外键，课程归属关系由迁移 `016` 加固；通用资源与多态关联仍需持续审核。生产环境还必须配置并验证数据库 TLS、备份/恢复演练、监控告警、邮件与对象存储；这些尚不因隔离环境代码测试通过而视为上线就绪。

## 邮件与文件存储配置边界

- 邮件支持 `console`、`webhook`、`disabled`。`console` 仅开发环境模拟打印；生产只接受 HTTPS webhook，URL 不得包含凭据、查询参数或片段，`MAIL_WEBHOOK_TOKEN` 仅由服务端持有。webhook 超时 10 秒、禁止重定向；停用返回 503 `MAIL_DISABLED`，未配置返回 503 `MAIL_NOT_CONFIGURED`，连接超时或非成功响应返回 502 `MAIL_DELIVERY_FAILED`。密码重置链接使用 `APP_BASE_URL`，令牌 30 分钟有效、单次使用并撤销会话。真实邮件服务商接入与投递验收尚未完成。
- 开发环境对象存储可使用 `OBJECT_STORAGE_DRIVER=local` 和 `MEDIA_LOCAL_DIR`；旧式 base64 附件使用 `UPLOAD_DIR`。S3 兼容存储需要 `OBJECT_STORAGE_ENDPOINT`、`OBJECT_STORAGE_BUCKET`、`OBJECT_STORAGE_ACCESS_KEY`、`OBJECT_STORAGE_SECRET_KEY`；生产要求 HTTPS 且配置完整，不回退 local。浏览器只接收短期签名 URL。真实 bucket、权限、生命周期和联通性仍需部署方验证。
- `KNOWLEDGE_RESOURCE_ROOT` 是公共知识原件、目录和索引的共享持久文件根，生产必须位于仓库、`public/`、`dist/` 与数据库之外；当前实现不使用 S3 驱动保存这批原件。有关 V2.10 原件下载和导入发布契约见 [前后端并行开发对接契约](前后端并行开发对接契约.md)。

## 数据安全

RLS 状态与显式开关：

```bash
npm run db:rls -- status
npm run db:preflight > backups/rls-preflight.json
npm run db:rls -- enable --yes --backup-file backups/yyyyMMdd-HHmmss.sql --preflight-file backups/rls-preflight.json
npm run db:rls -- disable --yes
```

启用前必须先应用 `032` 迁移、完成备份并在隔离环境验证。本地主库当前已应用 `001`–`036`，`032` 策略已安装但 RLS 未启用；`enable` 必须同时提供非空 `.sql`/`.tar.gz` 备份和无阻断、无待迁移/未知迁移且已包含 `032` 的只读预检 JSON，`disable` 必须 `--yes`，状态命令只读。

- `.env` 被 `.gitignore` 忽略，切勿把真实密码放入示例配置或提交记录。数据库、邮件、S3、会话和模型凭据由部署 secret manager 注入，不进入版本库、浏览器、日志、错误响应或压测输出。
- 既有 SQLite → PostgreSQL 报告仅证明当时覆盖范围的行数与规范化行哈希一致；报告版本早于迁移 `010`–`018`，也未完成当前 schema 的关系/租户完整性复核。不得把这份历史报告等同于当前全量数据迁移验收。
- 应用层已完成角色、班级、收件人、附件、成绩成员和官方共享资源只读边界加固；`app_meta` 不再跨租户回退，演示种子显式写入 demo 元数据。可选 RLS 已实现请求级连接上下文和策略迁移，本地主库已应用 `032` 策略但未启用 RLS。
- RLS 实施边界：受保护 HTTP 请求在同一 PostgreSQL 连接上设置 `app.tenant_id/app.user_id/app.account_type`，SSE 每次轮询单独建立上下文；后台任务、迁移、预检、冒烟和完整备份使用显式 `app.bypass_rls`。`users/sessions/password_reset_tokens/auth_rate_limits` 不纳入策略，保证认证先行。`032` 默认只安装策略，不启用 RLS；启用必须显式确认。
- 正式环境定期使用 `pg_dump` 备份，并在隔离环境演练恢复后再升级数据库迁移。生产启动会拒绝待迁移 schema、未知迁移版本、遗留演示租户或缺失正式管理员。
