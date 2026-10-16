# InvoiceFlow SaaS 详细设计

版本：2026-10-16。读者：接手项目的人类后端、前端、测试和运维工程师。

## 1. 产品范围与交付口径

InvoiceFlow 为组织提供票据上传、结构化提取、规则校验、人工复核、原文取回和 JSON/CSV 导出。SaaS 层承载账号、组织、成员、权限、容量和审计，票据管线仍是核心业务。

本次实现的是可运行的受控首版：邮箱密码账号、服务端会话、多组织、固定角色、真实数据库租户隔离、Starter 容量与组织审计。尚未实现收费、邮件验证、密码重置、SSO、邮件邀请、平台运营后台、PostgreSQL RLS、真实 OCR。不得把这些列为已上线能力。

当前生产仍是此前的单用户受保护版本。本设计与迁移只在本地实现和测试；切换生产属于独立发布步骤。

## 2. TeamSpace 参考与取舍

参考源码位于 `D:/appspace/githubdesgin/catalog/full-stack/F-U01`，而非 `D:/appspace/teamspace`。

| TeamSpace 概念 | InvoiceFlow 首版 | 原因 |
|---|---|---|
| 全局 User / Organization / Membership | 同样分层 | 一个账号可以加入多家组织 |
| Workspace / Project / Task | 首版不另建业务工作区层 | 财务文档直接归组织，避免三个空容器 |
| 菜单、角色模板、多角色关联 | OWNER / ADMIN / REVIEWER / UPLOADER / VIEWER | 先落实真实财务流程权限，后续再细化权限点 |
| PostgreSQL RLS + withOrg 事务 | SQLite + 显式租户查询条件 + HTTP 越权测试 | 保留现有部署形态；不能宣称已经拥有数据库 RLS |
| 邮箱邀请 / SSO / 计费事件 | 后续阶段 | 首版管理员按已注册用户 ID 添加成员；不发送邮件、不假装扣款 |
| 最后一个 OWNER 保护 | OWNER 在通用成员接口不可修改 | 首版不提供所有权转移或组织删除入口 |

不要直接复制 TeamSpace 的数据库、认证密钥、用户表或环境变量。InvoiceFlow 的账号和财务文档独立管理。

## 3. 人的使用旅程

1. 创建账号或登录；注册仅在服务端 `ALLOW_REGISTRATION=true` 时开放。
2. 创建组织，创建者在同一事务中成为 OWNER。
3. 从左侧组织选择器选择当前组织。切换时整页重载，清除已挂载页面的数据和草稿。
4. 同事注册后，在个人账号区域复制用户 ID；管理员明确将该账号加入本组织并指定角色。
5. 上传票据；后端验证当前用户会话和成员关系，再进行组织内去重与容量检查。
6. XML 进入解析与校验；PDF/图片缺少真实 OCR 时明确失败，不能生成假字段。
7. REVIEWER / ADMIN / OWNER 查看复核任务，保存修正并批准或拒绝；实际操作者取自认证上下文。
8. 按权限取回原文、导出结果；管理员查看成员、容量与审计。

用户切换到另一组织后，即使知道旧组织文档 ID，也不能通过当前组织读取原文或结果。

## 4. 组件边界

```mermaid
flowchart LR
  Browser[浏览器：组织选择与财务页面] --> Next[Next.js 同源 API 代理]
  Next --> Gateway[API 服务密钥检查]
  Gateway --> Session[会话验证与成员权限]
  Session --> Context[请求级组织上下文]
  Context --> SaaS[组织 / 成员 / 用量 / 审计]
  Context --> Pipeline[上传 / 提取 / 校验 / 复核 / 导出]
  SaaS --> SQLite[(SQLite)]
  Pipeline --> SQLite
  Pipeline --> Storage[私有本地文件或 MinIO]
```

- **Next.js**：SaaS 布局、登录页、组织选择器、组织工作台、既有文档页面。通过同源 `/api/v1` 访问后端。
- **API 网关密钥**：保护 Vercel 到 API 的服务调用，不代表具体用户身份。
- **SaasService**：验证不透明会话、有效用户、组织成员与固定角色。
- **AsyncLocalStorage**：在当前请求及其异步提取调用中传播已验证的 `userId / organizationId / role`。
- **业务服务**：使用 `documentWhere()` / `reviewWhere()` 进行租户过滤；不能信任上传 body 内的组织 ID。
- **Prisma / SQLite**：持久存储与事务；文件内容通过 Document 的私有 storageKey 找回。

## 5. 数据模型与约束

| 表 | 关键列 / 约束 | 用途 |
|---|---|---|
| User | UUID、唯一规范化 email、name、passwordHash、disabled | 全局身份；不直接拥有所有文档 |
| Session | 唯一 tokenHash、userId、expiresAt | 可撤销服务端会话，数据库不存原始 Cookie token |
| Organization | UUID、name、plan、documentLimit、memberLimit | 租户和套餐容量权威 |
| Membership | `(organizationId,userId)` 唯一、role、active | 用户在组织内的身份 |
| Document | organizationId 外键；`(organizationId,fileHash)` 唯一 | 组织内去重，相同原件可以被不同组织各自保存 |
| ExtractedField / LineItem | documentId 外键 | 子资源从父文档继承租户归属 |
| ValidationResult / ProcessingLog | documentId 外键 | 规则结果和处理轨迹 |
| ReviewTask / ReviewCorrection | documentId / reviewTaskId | 待复核状态和人工变更历史 |
| AuditEvent | organizationId、actorId、action、resourceId、detail | 组织管理与关键财务操作审计 |

`Document.organizationId` 默认 `legacy` 只为迁移兼容保留。SaaS 模式的创建路径必须显式写入认证组织，不能依赖该默认值。

既有金额仍存 Float。这是已知限制，不适合声明为完整财务账本。后续应统一以十进制定点字符串或最小货币单位存储，明确 JPY/KRW 与小数币种的精度；迁移时保留原字段文本与原件。

## 6. 身份与会话

注册密码 12–128 字符。使用 Node `scrypt`，每个账号独立随机盐，N=32768 / r=8 / p=1 / 输出 64 字节。校验使用恒定时间比较。登录错误不区分邮箱不存在或密码错误。

登录签发 32 字节随机 token。浏览器 Cookie 为 `invoiceflow_session`，HttpOnly、SameSite=Lax、Path=/，生产 Secure，七天有效。数据库只保存 token 的 SHA-256。退出仅撤销当前会话；账号 disabled 后下一请求拒绝已有会话。

当前登录/注册有单进程 IP 频率限制。生产多副本需要共享限流存储；代理 IP 可信范围也必须明确，不能简单信任任意 X-Forwarded-For。邮件验证、找回密码、MFA、全会话撤销界面尚未实现，因此公共注册默认关闭。

## 7. 租户上下文与防泄漏规则

浏览器在 sessionStorage 存当前组织 ID，Axios 写入 `x-organization-id`。该值是选择意图，不是授权凭证。服务端每次查当前会话用户的有效 Membership，成功后才建立请求上下文。

身份级端点 `/saas/me`、创建组织和认证端点不附加组织头，防止用户被移除后无法查看仍可访问的组织。业务端点缺少组织上下文返回 403，不回退到第一家组织。

服务层约束：

- Document 的列表、计数、详情、删除、原文、导出、提取认领、校验和最终状态更新，都携带组织条件。
- ReviewTask 查询通过 `document.organizationId` 限制。修正字段前，必须先读取当前组织内的复核任务。
- 子表查询只能在已授权父资源下执行；查询校验结果时直接通过父文档关系过滤。
- 外组织文档/复核 ID 返回 404；校验结果子列表在父关系过滤下返回空数组，不泄漏数据。
- 批量导出必须过滤组织，不能为了便利导出全库。
- 原文件使用随机私有 key，不能开放整个 uploads 文件夹作为静态资源。私有存储 key 不是授权替代品。
- 新增后台队列时，任务必须持久保存组织 ID，并显式恢复上下文；不能只传 documentId 后使用无租户客户端读取。

当前方案依赖应用层所有查询遵守约束。未来 PostgreSQL RLS 应作为额外防线，组织变量用事务内 `SET LOCAL`，避免连接池跨请求残留；不可用全局进程变量保存当前组织。

## 8. 固定角色权限矩阵

| 操作 | OWNER | ADMIN | REVIEWER | UPLOADER | VIEWER |
|---|---|---|---|---|---|
| 读取列表、详情、原文、校验、导出 | 是 | 是 | 是 | 是 | 是 |
| 上传、手动重新提取 | 是 | 是 | 是 | 是 | 否 |
| 手动校验、保存修正、批准/拒绝 | 是 | 是 | 是 | 否 | 否 |
| 删除文档 | 是 | 是 | 否 | 否 | 否 |
| 查看用量 | 是 | 是 | 是 | 是 | 是 |
| 成员管理、组织审计 | 是 | 是 | 否 | 否 | 否 |
| 变更 OWNER / 自身角色 | 否 | 否 | 否 | 否 | 否 |

任意已登录用户可以创建新组织，但不能借创建接口加入已有组织；每账号最多拥有十个组织。角色校验在后端执行，菜单隐藏不构成授权。路径大小写/末尾斜杠先归一化，防止绕过中间件角色判断。

## 9. 状态与事务

文档流程：`uploaded → processing → extracted → approved / needs_review → approved / rejected`；解析失败为 error。

- 提取仅原子认领 uploaded/error；字段、行项目和 extracted 状态在一笔事务提交。
- 校验读取快照后，在写事务中比较 organizationId、状态与 updatedAt；人工修正会推进同一父版本。
- 校验结果替换旧集合，不重复追加；同一文档重用待复核任务。
- 人审只能认领 needs_review 文档和 pending 任务；状态与审计日志同事务。SaaS 模式 assignedTo 使用真实 userId，忽略客户端伪造值。
- 已有人为修正的任务不会因重新校验而自动通过。

人工批准可以覆盖失败校验，是人的最终决定；不能把“人工批准”当作校验全部通过。缺失字段目前不能通过修正接口新增，UI 只编辑已提取字段。

## 10. 配额与审计

Starter 为每组织最多保存 100 份文档和 5 名有效成员。这是容量限制，不是月账单或已付费权益。删除文档释放容量；同组织重复文件不增加份数；失败文档仍占保存容量。

上传在组织写锁事务内重新计数并创建文档，防止并发突破容量。保存失败时清理此次上传的新存储对象；唯一键冲突返回组织内已有文档。成员添加/重新启用同样检查席位。OWNER 不能通过普通成员接口被停用。

审计涵盖 organization.create、member.add/update、document.upload/delete、review.correct/resolve。组织审计列表只读当前组织，最多一百条。detail 不保存密码/token，也不复制整份原件；原始字段修正保留在授权的 ReviewCorrection 中。

## 11. 发布与后续扩展

兼容开关为 `SAAS_ENABLED`，API 与 Web 必须一致。false 保留 Basic Auth 单用户入口；true 使用用户会话，服务间 API_ACCESS_KEY 仍必需。新数据库结构需要先迁移，不能只改环境变量。

生产变更前完成旧数据备份/恢复演练、legacy 组织归属确认、成员初始化与两个组织越权验收。本次没有对生产执行迁移或开放注册。

后续顺序建议：验证邮件与账号恢复 → 真实 OCR 和国家规则插件 → PostgreSQL/RLS 与队列 → 发票级细粒度共享 → 邮件邀请/SSO → 真实订阅计费与幂等回调。收费界面必须由实际支付状态和权益事件驱动，不能让前端自行修改 plan。

接口见 [SAAS-API.md](SAAS-API.md)，开发/部署步骤见 [DEVELOPMENT.md](DEVELOPMENT.md)，国家样例见 [APAC-INVOICES.md](APAC-INVOICES.md)。
