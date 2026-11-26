# 新思智教

面向《习近平新时代中国特色社会主义思想概论》的课程教学智能体。当前版本为 **Node.js + PostgreSQL 全栈应用**，包含教师端、学生端、Obsidian 式课程知识库、AI 答疑/思辨/出题/验收和后台业务 API。

> 当前定位：可本地一体启动的教学平台 MVP。业务数据存储在 PostgreSQL，前端不再内置学生、考勤、新闻、知识库或演示业务数据。邮件 webhook、local/S3 存储、备份恢复和压测已有代码路径；本机已完成独立临时集群的真实隔离恢复演练及 50/100/200 并发基线，但真实邮件投递、生产对象存储、生产异地备份与恢复演练仍未完成，上线前还必须验证监控和真实模型配额。

> 功能总览、教师/学生/管理员职责划分及生产上线目标架构见 [功能全景与上线架构规划](docs/功能全景与上线架构规划.md)。

> 新增功能的前后端职责划分、API 契约和联调清单见 [前后端并行开发对接契约](docs/前后端并行开发对接契约.md)。

## 目录结构

```text
.
├── public/                     # 前端运行资源
│   ├── index.html
│   └── assets/
│       ├── app.js              # 核心壳：图标、导航、状态、认证、启动
│       ├── app.data.js         # 课程/问题/素材/题库/试卷/时政交互
│       ├── app.daily.js        # 师生共用每日要闻模块
│       ├── app.teacher.js      # 教师端页面与教学工具
│       ├── app.student.js      # 学生端页面、知识图谱、AI 对话
│       ├── app.knowledge.js    # Obsidian 式课程知识库
│       ├── app.admin.js        # 管理员控制台
│       ├── cloud.js            # 后端 API 适配层，保留 Auth/Profiles/DB/askLLM 接口
│       └── style.css           # 响应式设计系统
├── server/                     # 后端服务
│   ├── index.mjs               # HTTP API、认证、静态站点托管
│   ├── config.mjs              # 环境配置与 AI Provider 配置
│   ├── db.mjs                  # PostgreSQL 连接池、异步访问与迁移
│   ├── auth.mjs                # 密码、会话与账号身份认证
│   ├── seed.mjs                # 演示租户与种子数据
│   ├── migrations/             # 数据库迁移
│   └── services/               # 业务、权限、AI、知识库、通知任务
├── data/
│   ├── teaching/               # 学生与考勤源数据
│   ├── knowledge/              # 课件知识库源数据
│   ├── seed/                   # 主数据、演示业务与新闻种子
│   └── generated/              # 非公开生成资源，不进入静态站点
├── scripts/                    # 构建、检查、数据库 CLI
├── tests/                      # 后端自动化测试
├── docker/
│   └── entrypoint.sh           # 容器启动：迁移、首次管理员引导、启动服务
├── prototype/                  # 离线交互原型
├── archive/                    # 需求、方案、教材与比赛材料
├── docs/                       # 审查、评审和演示说明
├── Dockerfile                  # 多阶段生产镜像
├── compose.yaml                # 生产应用容器编排（外部 PostgreSQL/S3）
├── package.json
├── .env.example
└── .gitignore
```

`dist/` 由构建命令生成。后端不会把 `data/`、`server/`、`archive/` 作为静态文件暴露。

## 本地一体启动

要求 Node.js 20.11 或更高版本，并准备可访问的 PostgreSQL。首次安装执行 `npm install`，复制 `.env.example` 为 `.env` 并填写数据库连接信息。当前迁移和回归环境已在 PostgreSQL 18.7 验证。

```bash
npm run dev
```

启动后访问：

- 平台首页：<http://127.0.0.1:4173/>
- 评审登录：<http://127.0.0.1:4173/>
- 存活健康检查：<http://127.0.0.1:4173/api/health>（不查询数据库）
- 就绪检查：<http://127.0.0.1:4173/api/ready>（查询数据库并核对迁移；未就绪返回 503）

开发环境首次启动会自动执行 PostgreSQL 迁移；若库中没有演示租户，还会写入演示种子。生产环境部署和启动保护见下方“数据库管理”。演示账号：

- 教师：`teacher@xszj.edu.cn` / `123456`
- 学生：`student@xszj.edu.cn` / `123456`
- 管理员：`admin@xszj.edu.cn` / `admin123456`

管理员登录后依据账号本体的唯一类型进入“管理员控制台”。控制台沿用工作区原有的左侧导航，在“管理员控制台”下直接展开概览、在线状态、课程申请、账号管理、学院管理、数据表、SQL 控制台、AI 服务与平台设置九个分区，不新增第二层 Dock；页面内容全部复用教师端/学生端同一套 `stat-grid/stat-card`、`panel`、`list-row`、`learning-table`、`tag` 与表单组件，不另建管理员专属视觉。可发放学生/教师/管理员账号、审批课程加入申请、查看基于真实登录会话与 SSE 连接的账号在线状态，并进入知识库管理页。登录页只需填写邮箱和密码，不提供身份/类型选择；教师角色申请与公开注册均已停用，查询参数不会自动登录。

### 生产容器部署

容器交付包含多阶段 `Dockerfile`、只读根文件系统的 `compose.yaml` 和自动迁移入口。数据库与对象存储使用外部生产服务，不把 PostgreSQL 或明文凭据打包进镜像。

前置条件：

- 可用的 Docker 与 Compose v2；本仓库只提供静态检查，实际构建需在 Docker 环境执行。
- 外部 PostgreSQL 18，`DATABASE_URL` 使用 TLS，数据库角色具备当前 schema 的迁移和业务权限。
- 生产 S3 兼容存储、HTTPS 邮件 webhook、真实 AI Provider 和至少 32 字符的随机 `SESSION_SECRET`。
- 所有应用实例共享同一个 `KNOWLEDGE_HOST_PATH` 持久目录；目录内需包含 `data/knowledge/public-catalog.json`、`data/knowledge/public-search-index.json` 及目录引用的原件。

```bash
cp .env.example .env.production
# 编辑 .env.production，至少配置 DATABASE_URL、SESSION_SECRET、S3、邮件、AI 和 KNOWLEDGE_HOST_PATH
docker compose --env-file .env.production up -d --build
docker compose --env-file .env.production logs -f app
```

首次部署可临时设置 `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD`，入口会在迁移后创建正式管理员；完成后应从配置中移除。容器启动每次都会执行幂等迁移，生产代码本身仍拒绝在未迁移 schema 上运行。反向代理需关闭 SSE 缓冲，并将 `/api/health` 作为存活检查、`/api/ready` 作为就绪检查。

### 密码重置与邮件边界

- `POST /api/auth/password-reset/request` 接收 `{email,tenantId?}`。无论账号是否存在都返回同一成功提示；无效邮箱返回 400，邮件停用/未配置返回 503，webhook 投递失败返回 502。
- `POST /api/auth/password-reset/confirm` 接收 `{token,password}`。令牌 30 分钟有效且仅能使用一次；成功后清除当前会话 Cookie 并撤销该用户全部会话。
- 开发环境可使用 `MAIL_PROVIDER=console`，只在服务端控制台模拟打印，不实际投递。生产环境只接受 `MAIL_PROVIDER=webhook` 和 HTTPS `MAIL_WEBHOOK_URL`；`disabled` 明确返回 503 `MAIL_DISABLED`。webhook 超时为 10 秒，禁止重定向，凭据通过服务端 `MAIL_WEBHOOK_TOKEN` 发送，不放入 URL 或浏览器。
- 上述为实现与契约状态，不代表已经接入真实邮件服务商或完成投递验收。`APP_BASE_URL` 必须指向用户可访问的正式站点，生产凭据只从部署 secret manager 注入。

### 学生首次登录激活

- 管理员发放学生账号时可将初始密码留空；教师和管理员仍必须设置初始密码。空密码学生登录时返回 `403 ACCOUNT_ACTIVATION_REQUIRED`，前端强制进入全屏密码设置页，未完成激活不进入工作区。
- 管理员在用户列表点击“生成激活码”，调用 `POST /api/admin/users/:id/activation`。激活码为 8 位数字，10 分钟有效、仅显示一次；重新签发会立即使旧码失效，已设置密码的学生不能重复签发。
- 学生使用学号或邮箱、激活码和新密码调用 `POST /api/auth/activate`。激活码只存储 SHA-256，成功后设置 scrypt 密码、撤销旧会话并建立新会话；激活与登录共享现有请求限流表。
- 激活码属于一次性凭据，应通过安全渠道发放，不写入浏览器本地存储，也不出现在审计日志中。

### 实时消息与平台设置

- 师生问答、选课审批、课前任务、考勤、作业、补学和研学审核均写入统一通知中心，并通过同源 SSE 实时推送；支持序号补发、心跳、未读数量和会话过期关闭。
- 通知列表、未读计数和已读接口显式按租户+用户鉴权；匿名提问不泄露作者，成绩仅在教师确认发布后通知学生。
- 管理员“平台设置”可维护学校名称与默认评分维度；学校名称用于试卷抬头，评分维度合计必须为 100%。
- SSE 使用 PostgreSQL `LISTEN/NOTIFY` 跨实例实时广播，并以通知表 seq 轮询补发；监听连接断开自动重连，反向代理仍须关闭 SSE 缓冲。

可用环境变量调整端口、PostgreSQL 连接池、数据库与 AI 服务。数据库使用 `DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_USER`、`DB_PASSWORD`；`DB_POOL_MAX` 默认为 20。不要将真实凭据提交到版本库。

```bash
HOST=0.0.0.0 PORT=8080 npm run dev
```

## 数据库管理

```bash
npm run db:migrate   # 执行迁移
npm run db:seed      # 幂等写入演示种子
# 首次生产部署：在安全 secret manager 中设置一次性凭据并显式指定 NODE_ENV=production
INITIAL_ADMIN_EMAIL=admin@school.edu.cn INITIAL_ADMIN_PASSWORD='至少 16 位的一次性强密码' NODE_ENV=production npm run db:bootstrap-admin # 创建正式管理员，不创建演示账号
npm run db:reset     # 重置演示租户（保留其他租户）
npm run db:status    # 查看服务器版本、表统计与迁移记录
npm run db:preflight # 只读预检迁移关系，不写入业务库
npm run db:rls -- status # 查看可选 RLS 策略与启用状态
npm run db:smoke     # 只读业务冒烟与 50 路并发查询检查
npm run db:benchmark:questions # 临时表上的问题答复查询计划基准
npm run db:backup           # 使用 pg_dump 输出到项目根目录 backups/
npm run db:backup:full      # 数据库 + 知识目录/索引/引用原件 + 本地媒体的完整快照
npm run db:restore -- --yes --file backups/yyyyMMdd-HHmmss.sql # 显式确认后恢复
npm run db:restore:full -- --yes --file backups/yyyyMMdd-HHmmss-full.tar.gz # 完整恢复；覆盖已有文件需 --replace-files
```

应用只使用 PostgreSQL，不再维护 SQLite 运行时代码。历史 PostgreSQL 导入报告记录了当时迁移范围的行数与规范化全行 SHA-256 校验；其版本早于迁移 `010`–`018`，不代表当前数据库结构和全部历史数据已经复核通过。迁移状态与历史数据验收边界见 [PostgreSQL 迁移与运维](docs/PostgreSQL迁移与运维.md)。生产环境默认要求数据库 TLS `verify-full`，可通过 `DB_SSL_CA_FILE` 指定 CA；不得为生产关闭 TLS。

`db:backup` 先读取 `current_user` / `rolsuper`，再调用 PostgreSQL 客户端 `pg_dump` 生成不含 owner/privilege 的明文 SQL；失败或空输出会删除半成品。`db:restore` 必须同时提供 `--yes --file`，拒绝不存在、目录或空文件，并用 `psql` 核对 `current_database()` 后以 `ON_ERROR_STOP=1`、`--single-transaction` 恢复。恢复会覆盖目标库中对应对象，但不会自动删除无关对象，不等于干净克隆；只能对已备份的隔离目标演练。2026-11-26 已使用独立临时 PostgreSQL 18 集群完成一次真实恢复演练，恢复后 77 表、25 迁移及核心数据量与主库一致，只读 preflight 通过。

`db:backup:full` 在 SQL 备份基础上生成 `tar.gz` 和 `.sha256`，清单记录迁移版本、知识 generation、每个文件的大小与 SHA-256；本地驱动会纳入媒体/旧上传目录，知识资源只纳入目录、索引及目录引用的原件。恢复前先校验归档类型、路径、侧车哈希和清单哈希，再原子替换文件，数据库恢复失败会回滚文件。目标文件已存在时必须显式添加 `--replace-files`。生产 S3 不把对象伪报为已备份：需提供 `--s3-snapshot-manifest`，恢复时先还原外部对象快照再添加 `--external-objects-ready`。完整备份仍须配合异地留存、加密、保留期和定期恢复演练。

## 课程知识库与时政采集

教师端“推送讲解重点”和学生端“材料分析训练”直接检索当前课程知识库，显示教材/课件来源位置；找不到匹配片段时明确提示，不再以固定章节组合或虚构材料代替资料。教师推送内容包含所选章节的真实来源片段。知识网络直接嵌入笔记主区，版本/来源下移；支持 25%–400% 缩放并显示当前比例，从网络打开笔记会切换到对应编辑器。

时政速览由独立脚本从央视网、中国新闻网和新华网公开栏目采集**标题、短摘要（信源提供时）、来源、发布时间和原文链接**；不下载或保存整篇新闻正文。采集保留来源署名、最近 72 小时范围、重复标题去重、按租户幂等更新及失败来源日志。教师端“备课素材”和师生共用“每日要闻”均按实际发布时间倒序，不按来源排序。“每日要闻”额外从中国青年报、中国青年网采集青年学习资讯，从中国大学生在线、中国教育新闻网采集大学生活与高等教育资讯，支持分类、搜索、日期分组、教师收藏素材和学生阅读记录；前端不内置演示新闻，`data/seed/news.json` 保持为空。首次执行前需完成数据库迁移；Windows 本地计划任务使用系统时区，以下命令要求系统时区为中国标准时间（UTC+08:00）：

```powershell
npm run db:migrate
npm run news:schedule:install      # 每天北京时间 07:00、12:00 自动采集
npm run news:schedule:remove       # 移除计划任务
```

新闻内容只能由采集脚本写入，不提供手工添加入口；`npm run news:fetch` 仅用于部署联调诊断，日常更新由计划任务自动执行。2026-11-27 12:00 本机任务实际执行成功（LastTaskResult=0），主库已有时政、青年学习、大学生活三类真实内容，API 复验 72 小时时效与发布时间倒序均通过。任务以当前 Windows 用户交互身份运行；电脑关机时无法采集，会在下次开机后补跑。可查看 `data/logs/news-fetch.log`。若云端部署，应使用云平台 Cron 每天北京时间 07:00 和 12:00 触发 `node scripts/news/fetch.mjs`；若 Cron 使用 UTC，表达式为 `0 23,4 * * *`，不要依赖开发电脑的计划任务。栏目页面与抓取规则可能调整，部署前应重新确认各站 robots/使用条款；新闻标题、摘要仍归原媒体所有，页面展示保留可核验的原文链接。

## 管理员控制台

本地演示管理员账号：`admin@xszj.edu.cn` / `admin123456`（仅非生产种子使用）。正式管理员须通过 `npm run db:bootstrap-admin` 创建。

功能：

- 管理员九个分区直接嵌套在工作区原有左侧导航中，不新增第二层 Dock；切换分区时页面标题、面包屑和选中态同步更新；
- 在线状态：按账号展示在线/空闲/离线、最近活动、登录设备与 IP、有效会话数，15 秒自动刷新；在线判定来自未过期登录会话与实时通知连接，不使用模拟数据；
- 当前租户的数据表列表、字段结构、分页与文本搜索；除 `knowledge_notes` 外均为只读视图，课程、账号、考勤、成绩、作业等数据从对应业务工作流维护；
- 非系统表的行级新增、编辑、删除，关联数据强制校验当前租户；
- SQL 控制台：始终只读，仅支持单条白名单 SELECT；租户表查询必须带当前 `tenant_id` 条件，业务写入统一使用对应工作流或知识笔记 CRUD；
- 危险语句、敏感哈希字段和跨租户查询拦截，系统/审计表只读，全程审计；
- 管理员发放账号，以及账号姓名、学院、唯一类型、状态和密码重置；
- 永久删除账号：事务内撤销会话与角色并级联清理学生选课、考勤、作业、成绩与通知；不能删除自己或租户最后一个可用管理员；账号被课程、资源、文件或成绩导入等业务历史引用时明确返回 409 并提示改用禁用；
- 课程加入申请审批（教师类型申请已停用）；
- AI Provider、调用量、失败数和审计日志查看；
- 教学文件/媒体失败、通知任务投递、成绩导入更正与发布状态治理概览；
- 租户存储配额配置与有效 pending/ready 占用展示，超限上传返回 `STORAGE_QUOTA_EXCEEDED`；
- 管理员按租户和课程授权导出成绩 CSV，导出动作留审计；
- 知识库管理入口。

原始 SQL 写入仅对少数非租户系统表保留，并受 `ADMIN_SQL_WRITE_ENABLED` 开关控制；业务表请使用行级 CRUD，避免绕过租户与外键校验。

## AI Provider 切换

复制 `.env.example` 为 `.env`，按需配置：

```env
AI_PROVIDER=auto
```

支持：

| Provider | 用途 | 配置 |
|---|---|---|
| `minimax` | MiniMax M Plan / Token Plan，Anthropic 兼容协议 | `MINIMAX_BASE_URL`、`MINIMAX_API_KEY` 或 `MINIMAX_API_KEY_FILE`、`MINIMAX_MODEL` |
| `qoder` | Qoder 站点函数代理，OpenAI 兼容协议 | `QODER_AI_ENDPOINT`、`QODER_AI_API_KEY`、`QODER_AI_MODEL` |
| `openai` | 任意 OpenAI 兼容模型服务 | `AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL` |
| `demo` | 无密钥本地桩，基于数据库课件生成回答 | 无需配置 |
| `auto` | 优先 qoder，其次 minimax、openai；非生产无凭据时使用 demo | 自动选择 |

### MiniMax Token Plan 密钥安全

- Token Plan / M Plan 订阅 Key 只使用 Anthropic 兼容端点 `https://api.minimax.cn/anthropic`；不要改用按量付费的 OpenAI 兼容端点。
- 本地开发：密钥放在 `.secrets/minimax.key`（已同时加入 `.gitignore` 与 `.dockerignore`），`.env` 只引用 `MINIMAX_API_KEY_FILE=.secrets/minimax.key`，建议 `chmod 600`。
- 云端：通过 secret manager 注入 `MINIMAX_API_KEY`，或把 secret 挂载为文件并设置 `MINIMAX_API_KEY_FILE=/run/secrets/minimax_api_key`；不要把密钥写入镜像、`.env.production`、前端 bundle、日志或错误响应。
- 可选模型：`MiniMax-M3.1-Flash`（默认）、`MiniMax-M3`、`MiniMax-M2.7`、`MiniMax-M2.7-highspeed`。管理员可在“AI 服务 → Token Plan 模型选择”按租户切换；推理档位由 `MINIMAX_EFFORT` 控制，默认 `medium`。
- 生产启动必须设置至少 32 字符的随机 `SESSION_SECRET`。所有 AI 请求经服务端网关，记录用途、Provider、状态与错误。
- 学生课程问答支持按会话选择 Token Plan 模型，并提供可折叠的历史会话栏与主动新建会话；历史列表只展示 AI 自动总结的会话标题、更新时间与消息数，不展示回答正文；历史消息按当前账号隔离。
- 教师端“出题与题库”支持拍题 OCR 录入，“备课素材”支持拍照录入内容。图片只在本次识别中使用，识别结果先填入表单，必须由教师核对后保存，不会自动入库。

所有 AI 请求经服务端网关，记录用途、Provider、状态与错误。生产环境禁止 `demo`：`AI_PROVIDER=auto` 无真实 qoder/minimax/openai 凭据、显式 `demo` 或真实 Provider 缺少必要凭据时，AI 入口统一返回 `503 AI_NOT_CONFIGURED`，不会生成假回答、假组卷或启发式评分；非 AI 教学功能仍可使用。正式使用时应配置真实模型密钥、限额、超时和内容安全策略。

## 课程知识与公共原件

教师端和学生端的课程笔记仍支持 Markdown 编辑、标签、全文检索、`[[知识点标题]]` 双向链接、版本历史、资料关联和知识网络。课程私有笔记与公共官方原件使用不同授权和发布边界。

V2.10 已冻结公共知识原件访问与文件式导入/发布契约，公共范围仅含 `courseware`、`textbook`、`syllabus`；学生问题和教学参考报告不会因被解析而自动公开：

- 任一已认证用户可读取已发布资源元数据 `GET /api/knowledge/resources/:documentId`，并通过 `GET/HEAD /download` 受控下载；支持 `disposition=inline` 与 Range，响应不缓存并写审计。
- 仅管理员可列出资源、通过 `POST /api/knowledge/resources` 从已就绪 `fileId` 导入草稿，执行 publish/withdraw；已发布资源必须先撤回再替换或删除。
- 原件持久化在 `KNOWLEDGE_RESOURCE_ROOT` 下的 `managed/`，目录和索引记录版本、SHA-256、大小与状态；客户端不能提交服务器路径。生产资源根必须位于仓库、`public/`、`dist/` 和数据库之外，并由多实例共享同一只读发布版本。
- 路由和 DTO 见 [前后端并行开发对接契约 V2.10](docs/前后端并行开发对接契约.md)。代码接通不等于真实学校原件导入、发布流程和端到端验收已经完成。

### local / S3 存储

- 开发环境 `OBJECT_STORAGE_DRIVER=local` 将媒体和上传意图文件写入 `MEDIA_LOCAL_DIR`（默认 `data/media/`）；旧式 JSON base64 附件写入 `UPLOAD_DIR`（默认 `data/uploads/`）。
- 配置 `OBJECT_STORAGE_ENDPOINT`、`OBJECT_STORAGE_BUCKET`、`OBJECT_STORAGE_ACCESS_KEY`、`OBJECT_STORAGE_SECRET_KEY` 后可使用 S3 兼容存储；生产环境要求 HTTPS endpoint 和完整 S3 配置，不再回退 local。
- 浏览器只获得短期上传/播放授权，Access Key/Secret Key 不进入前端、日志或 API 响应。生产凭据、bucket 策略、生命周期、异地备份和真实 S3 联通性仍需部署方配置验证。
- 公共知识原件当前使用共享持久文件系统，不走上述 S3 驱动；`db:backup:full` 可纳入本地知识原件，生产 S3 媒体仍需独立对象快照清单。

## 教学数据闭环

- 用户账号及其唯一类型由管理员统一发放；后端不提供公开注册，课程加入审批只维护课程成员关系；
- 课程、行政班、教学组、课次、考试和成员可在教师端维护；
- 学生预习同时写入问题与学习事件，答疑、思辨、实践、考勤同步更新画像；
- 提醒支持单次、每日、每周规则，自动生成通知任务和站内通知；
- 考勤保存学生级出勤、迟到、请假、缺席状态，并汇总到班级考勤；
- 实践报告支持附件、多次提交版本、AI 验收、教师终审与成绩发布。

## 健康、就绪与压测

- `GET /api/health` 只报告进程存活、启动时长、API 请求统计和 PostgreSQL 连接池 `total/idle/waiting/max`，并返回通知监听状态、重连次数、轮询兜底间隔；不把数据库可用性当作存活条件。
- `GET /api/ready` 执行 `SELECT 1` 并核对已应用迁移与当前代码集合；数据库不可用、schema 缺失、待迁移或未知迁移均返回 503 `NOT_READY`。
- 管理员会话访问 `GET /api/admin/ops`，返回当前租户的通知任务、课前汇总、AI 错误和审计计数；不返回任务错误正文、AI 提示词、密钥或审计详情。

`load:test` 先按 `LOGIN_CONCURRENCY` 建立教师会话池，再由 `CONCURRENCY` 个请求 worker 共享会话并轮询 `/api/bootstrap` 与 `/api/dashboard`。将登录并发与请求并发解耦，可以避免单账号登录限流干扰业务接口容量测量。必须显式提供测试账号密码，输出含登录在内的 RPS、P50/P95/P99、错误率、请求分布和取消计数；日志不输出密码、Cookie 或响应正文。Ctrl+C / SIGTERM 会取消进行中请求、打印汇总并以 130/143 退出。

```bash
# 仅在获得授权的测试环境执行；凭据通过环境/secret manager 注入，勿写入命令历史
BASE_URL=http://127.0.0.1:4173 EMAIL=teacher@example.edu.cn PASSWORD="$LOAD_TEST_PASSWORD" TENANT_ID=demo CONCURRENCY=50 LOGIN_CONCURRENCY=10 DURATION_SECONDS=30 npm run load:test
```

`CONCURRENCY` 和 `LOGIN_CONCURRENCY` 均支持 1–1000 的整数，登录并发默认等于请求并发且不会超过请求并发；`DURATION_SECONDS` 支持 1–86400。脚本读取项目 `.env`，也可由部署环境覆盖。不得对生产环境或有真实用户数据的系统运行压测；代码和 mock 测试通过不代表容量验收完成。

## 检查、测试与构建

```bash
npm run check       # JS/JSON/资源/文档链接检查
npm run knowledge:build # 从教材、课件与教学资料重建知识库
npm test            # 后端自动化测试
node --test tests/ops-mail.test.mjs # 邮件、运维指标与脚本 mock 回归（不需要 pg_dump/psql）
npm run data:build  # 生成非公开数据资源
npm run build       # 生成 dist/
npm run container:check # 静态检查 Dockerfile、Compose 与入口脚本
```

GitHub Actions 工作流 [.github/workflows/ci.yml](.github/workflows/ci.yml) 在 push、pull request 和手动触发时运行：Node.js 22 + PostgreSQL 18 执行依赖安装、`check`、全量回归和构建，并上传 `dist`；独立 Docker 作业在 Runner 上构建镜像且不推送。工作流已通过本地静态门禁，首次推送后的远端执行结果仍需在 GitHub 查看。

生产启动：

```bash
npm run build
NODE_ENV=production npm start
```

生产环境必须配置 `SESSION_SECRET`。后端直接托管 `dist/`，不需要额外静态服务器。

## 数据维护

- 学生与考勤：修改 `data/teaching/*.json` 后执行 `npm run db:seed`
- 名单与签到导入：`npm run teaching:import -- --dry-run` 预览，`npm run teaching:import -- --apply` 写入 PostgreSQL；合并班按实际班级分别汇总
- 课程知识库：修改 `motions/` 课件/教学参考或 `archive/课程资料/` 后，依次执行 `npm run knowledge:build`、`npm run data:build`、`npm run db:seed`
- 知识构建产物：`data/knowledge/knowledge.json` 为完整数据，`build-report.json` 记录来源覆盖与告警，`ocr-cache.json` 缓存本地中文 OCR 结果
- 新闻与演示业务：修改 `data/seed/*.json` 后执行 `npm run db:seed`
- 前端不再加载 `realdata.js` 或 `knowledge.js`

## 安全与部署边界

- 密码使用 scrypt 哈希，会话使用 HttpOnly Cookie，登录限流记录在 PostgreSQL 中跨实例共享
- 账号本体绑定唯一 `accountType`（student/teacher/admin），登录入口由该字段决定；用户不可自助注册、选择身份或提权
- 所有业务查询按租户、课程成员和角色进行服务端授权
- 管理员数据表、SQL 与知识库操作按当前租户隔离，敏感字段脱敏，除知识笔记外的数据表只读
- 写操作记录审计日志
- AI 请求记录 Provider、用途和错误
- 当前服务使用 PostgreSQL，应用层执行租户/角色授权；代码已提供请求级数据库上下文和可选 RLS 策略迁移 `032`，本地主库已应用 `001`–`036`，`032` 策略已安装但 RLS 未启用。启用必须先备份并生成只读预检结果，再显式执行 `npm run db:rls -- enable --yes --backup-file <备份文件> --preflight-file <预检JSON>`；生产化仍需验证异地定期备份与恢复、监控告警、真实邮件和对象存储
- 数据库、邮件 webhook、S3、会话与模型凭据只由服务端/部署系统持有；不得提交到 Git、写入浏览器 bundle、压测日志或错误响应

## 相关文档

- [项目结构与功能完成度审查](docs/项目结构与功能完成度审查.md)
- [评审体验说明](docs/评审体验说明.md)
- [PostgreSQL 迁移与运维](docs/PostgreSQL迁移与运维.md)
- [原型演示说明](docs/原型演示说明.md)
- [评审二维码](docs/assets/新思智教-评审体验二维码.png)
