# 人类开发者上手、开发与发布手册

## 1. 阅读顺序

1. [SAAS-DESIGN.md](SAAS-DESIGN.md)：产品范围、架构、数据和权限。
2. [SAAS-API.md](SAAS-API.md)：实际 HTTP 契约。
3. 本文：本地运行、代码定位、开发步骤、迁移发布。
4. [APAC-INVOICES.md](APAC-INVOICES.md)：日/韩/新加坡来源、能力边界和扩展方法。
5. [SAAS-VERIFICATION.md](SAAS-VERIFICATION.md)：本次验证证据与未验证项。

不要从“有登录页”推断已经实现用户权限，也不要从“XML 可解析”推断税务合规。以服务端路径和验收脚本为准。

## 2. 项目目录

```text
apps/api/
  prisma/schema.prisma                 数据模型
  prisma/migrations/                   SQLite 迁移
  generated/client/                    生成产物，不入 Git
  src/main.ts                          服务密钥 → SaaS 中间件 → Nest 控制器
  src/saas/context.ts                  请求级租户上下文与查询过滤帮助函数
  src/saas/saas.service.ts              会话、组织、成员、配额用量、审计
  src/saas/saas.module.ts               SaaS 路由与模块装配
  src/documents/                       上传、列表、原文、删除
  src/extraction/                      分类、解析、提取事务
  src/validation/                      规则与状态判定事务
  src/review/                          字段修正、批准/拒绝
  src/export/                          JSON/CSV
  src/storage/                         私有 local/MinIO
apps/web/src/
  middleware.ts                        旧 Basic/SaaS 模式选择、同源写入、服务 key 注入
  lib/api.ts                           Axios 与组织头
  components/saas-shell.tsx             登录态门控、组织切换、SaaS 布局
  app/login/page.tsx                    登录/受控注册
  app/workspace/page.tsx                组织、成员、用量和审计工作台
  app/upload|documents|review|metrics/  核心业务页面
scripts/                               可复现回归
docs/                                  设计、接口、开发、验收和来源清单
data/、.test-runs/、artifacts/           本机数据与证据，均不入 Git
```

Prisma 客户端改到项目内独立目录，是为避免 Windows 上已有进程锁定 node_modules 中的 DLL。重新生成前仍应停止使用这个客户端的本项目开发进程，不要停止用户无关进程。生成目录被 Git、Docker 和 Vercel 上传忽略；构建镜像必须在 Linux 中重新生成。

## 3. 依赖与启动

采用 Node 22、pnpm 12.4.2。安装前确认 `node --version`、`pnpm --version` 和可执行路径，不混用其他项目的 node_modules。

```powershell
pnpm install --frozen-lockfile
pnpm db:generate
pnpm --filter @invoiceflow/shared build
if (!(Test-Path .env)) { Copy-Item .env.example .env }
if (!(Test-Path apps/api/.env)) { Copy-Item apps/api/.env.example apps/api/.env }
```

使用自己的 `.env` 路径与数据库；不要覆盖已有配置。API 和 Web 是独立进程，API 的 ConfigModule 从当前目录加载 `.env`。最不含糊的方式是分别设置进程环境变量，再从正确目录启动。

本地正常数据库迁移：

```powershell
$env:DATABASE_URL='file:D:/appspace/invoiceflow/data/local.db'
pnpm db:deploy
```

需先创建父目录。当前这台 Windows 机器的 Prisma schema engine 执行 migrate deploy 返回了没有进一步诊断的 Schema engine error；**本次不能将该命令列为本机已通过**。如只需要可丢弃的验收环境，可使用下面的受限辅助脚本，它只允许新建 `.test-runs` 内的库，直接执行已提交 SQL，并检查外键；它不伪造 Prisma 迁移历史，不能拿来接管已有或生产库：

```powershell
python scripts/init-test-db.py .test-runs/my-saas.db
python scripts/migration-smoke.py
```

API 终端（项目根目录；示例端口为本次验收端口）：

```powershell
$env:DATABASE_URL='file:D:/appspace/invoiceflow/.test-runs/my-saas.db'
$env:SAAS_ENABLED='true'
$env:ALLOW_REGISTRATION='true'
$env:STORAGE_DRIVER='local'
$env:STORAGE_PATH='D:/appspace/invoiceflow/.test-runs/my-uploads'
$env:WEB_URL='http://127.0.0.1:3181'
$env:APP_PORT='3180'
$env:OCR_PROVIDER='disabled'
node apps/api/node_modules/typescript/bin/tsc --project apps/api/tsconfig.json --incremental false
node apps/api/dist/main.js
```

Web 终端（`apps/web` 目录）：

```powershell
$env:SAAS_ENABLED='true'
$env:API_INTERNAL_URL='http://127.0.0.1:3180'
node node_modules/next/dist/bin/next dev -p 3181 -H 127.0.0.1
```

访问 `http://127.0.0.1:3181/login`。注册 → 创建组织 → 上传 XML → 复核 → 导出。浏览器初次开发路由编译可能较慢；确认进程就绪后再判断页面是否失败。

此处 ALLOW_REGISTRATION=true 仅用于本机受控验收。生产公开注册前先实现邮箱所有权验证、账号恢复、共享限流和运营监控。

## 4. 开发时如何追一条真实链路

### 4.1 上传

`UploadPage → Axios /documents/upload → Next middleware → API key → SaasService.middleware → DocumentsController → DocumentsService.upload`。

控制器执行大小/MIME/扩展名校验。服务计算 SHA256，用认证组织过滤查重。写入新文件后，在组织锁事务中检查容量、创建 Document 与上传审计。失败清理本次新对象；相同组织唯一键竞争返回已有文档。

`enqueue()` 在父文档授权后启动异步 process。当前仍是进程内异步调用，进程崩溃可能丢任务。不能把日志中的“入队”描述成已经有持久队列。

### 4.2 提取与规则

`ClassifierService → ParserRegistry → 结构化 parser / requireOcr()`。XML 先做严格语法/资源检查，再按已识别格式解析。UBL/PINT 为命名空间和直接层级选择；CII/CN/FatturaPA 的字段选择仍有遗留正则。

字段和行项目整体事务提交后，ValidationService 从数据库快照计算规则，再在写事务中比较版本并更新结果与状态。不要在数据库事务里调用未来的 OCR HTTP 服务；外部 I/O 完成后再短事务提交。

### 4.3 人工复核

`DocumentDetail → corrections → resolve` 是两个独立业务请求。保存修正读取数据库原值，写 ReviewCorrection，并推进 Document.updatedAt。随后 corrected 结案必须存在修正记录。若第二步失败，已保存修正不会丢失，用户可重试结案。

不要相信客户端 originalValue、assignedTo 或 organizationId。原值来自数据库，实际操作者来自请求上下文。

### 4.4 导出与原文

导出和下载都先用组织条件读取 Document。原文通过数据库保存的私有 key 取回，不能接受客户端传文件系统路径。CSV 转义引号、保留零值，并防止以公式触发符开头的字段进入电子表格执行。

## 5. 常见开发任务

### 添加一个业务字段

1. 先确定其来源是 XML 原值、计算值还是人工字段，不能凭缺省值伪造。
2. 修改 parser 输出；必要时扩展 shared 字段定义和前端中文标签。
3. 在独立样例预期中加入该值，而非用 parser 自己生成 expected。
4. 检查详情、人工修正、导出和列表扁平化是否需要接入。
5. 增加缺失、零、负数、非法格式与重复节点测试。

### 添加国家支持

按 APAC 文档获取官方来源和版本。先判断是否复用 UBL/PINT；只有真正不同的结构才新增 parser。解析器负责读取事实，国家规则插件负责必填项、税种、舍入、登记号；在线核验是独立适配器，不可以把本地格式通过标成登记有效。

### 添加后台任务

任务至少保存 organizationId/documentId、状态、尝试次数、幂等键、输入版本。worker 在执行前校验对象归属，恢复租户上下文。用户撤销或组织停用策略要明确；取消和重试不得覆盖人工终态。

### 添加付费套餐

新增真实支付提供方、Subscription / BillingEvent / Entitlement 模型。Webhook 验签、provider event 唯一键、事务更新权益；客户端成功跳转只能触发查询，不能直接改变 plan。此阶段当前未实现。

## 6. 测试与最小发布回归

```powershell
node scripts/boundary.cjs
node scripts/xml-security.cjs
node scripts/regression.cjs
node scripts/money.cjs
python scripts/migration-smoke.py
python scripts/download-public-samples.py
node scripts/public-samples.cjs
```

并发测试需指向已迁移的专用库；SaaS HTTP 测试需另开 API 进程、启用注册：

```powershell
$env:DATABASE_URL='file:D:/appspace/invoiceflow/.test-runs/my-saas.db'
node scripts/concurrency.cjs
node scripts/saas-integration.cjs
```

测试进程不设置 SAAS_ENABLED=true，避免需要手工构造服务层请求上下文；HTTP 服务进程必须 true。脚本会产生测试用户、组织和文档，**不能指向生产**。

公开票样 HTTP 回归可通过 TEST_COOKIE / TEST_ORGANIZATION_ID 环境变量指定专用测试用户与组织，原文件 SHA256 必须匹配清单。XML 仅增加尾部随机注释来强制本次提取，不能把旧版本去重结果当作新版本验收。

## 7. 旧数据迁移与生产发布

迁移 `20261016090000_saas` 新建身份/组织表，预置一个无成员 legacy 组织，重建 Document 表并将所有既有行归入 legacy，保留 id、storageKey、字段和子表关系。全局 fileHash 唯一键替换为组织内唯一键。

发布操作顺序：

1. 停止写入，备份 SQLite 一致性副本和原文件目录，记录当前发布版本。
2. 在恢复出来的副本运行迁移，验证文档/字段数量、外键、原件 SHA256 和读取/导出。
3. 在同类 Linux 镜像中执行 Prisma migrate deploy；确认迁移历史正常。Windows 辅助脚本不能代替这个发布门禁。
4. 为实际负责人建立账号；确认 legacy 数据归属后，显式将其加入 legacy 组织。**不能默认把第一个注册用户设为全部旧财务数据的拥有者。**
5. 部署 API/Web，先保持 SAAS_ENABLED=false 验证兼容入口，再协调两端同时切为 true，并以该环境重新构建/部署 Web。生产 API_ACCESS_KEY 始终保留。
6. 注册按需受控开启，执行 A/B 组织原文、导出、复核、停用成员验收，验证 Cookie Secure/HTTPS。
7. 故障时停止写入，恢复数据库与原件同一时点备份和旧镜像；不要用旧代码直接写已变化的数据库。

本次未修改生产 schema、用户、成员或付费权益。管理员确认的 legacy 归属、备份恢复、Linux 迁移演练和生产验收仍是发布前工作。

## 8. 排障

- 401：检查服务 key、Session 是否存在且未过期、用户是否 disabled；不要打印 token 或密码。
- 403：检查组织选择、有效成员、角色、WEB_URL/Origin、容量；不能通过删除组织条件来“修复”。
- 切换组织后仍见旧数据：检查是否整页重载、Axios 是否发送新组织头、缓存 key 是否包含组织；不要共享跨租户缓存。
- Prisma DLL EPERM：重新生成到项目自有 generated/client；不要停止用户无关进程或覆盖锁定引擎。
- PDF/图片 error：见 [OCR 发布记录](OCR-RELEASE-2026-10-28.md)。本地 OCR 需要原生依赖和 OCR_PROVIDER=local；不能开启 mock 把错误包装成成功。
- Public sample 哈希变化：保留旧清单与证据，审查上游版本后显式更新来源；不能悄悄接受变化。
