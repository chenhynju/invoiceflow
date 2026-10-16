# SaaS API 与业务接入契约

所有端点前缀 `/api/v1`。本文件描述实际控制器，不是拟议接口清单。SaaS 模式关闭时 `/saas/*` 返回 404。

## 认证与公共规则

浏览器只访问同源 Next.js 代理。生产代理注入服务间 API key，用户 Cookie 另外承担身份认证。浏览器不能持有 API_ACCESS_KEY。

组织级请求携带 `x-organization-id: <UUID>`。每次验证该组织的有效成员。所有错误都不能通过响应泄露别的组织原文、字段或账号凭据。

| HTTP | 语义 |
|---|---|
| 400 | 参数无效；密码太短；非法角色或页码 |
| 401 | 缺少/过期/撤销会话，或用户被禁用 |
| 403 | 未选择组织、无成员关系、角色不足或容量上限 |
| 404 | 当前作用域内资源不存在；或 SaaS 模式未开放 |
| 409 | 重复账号、重复成员、已经结束的复核或并发版本冲突 |
| 429 | 登录/注册频率限制 |

POST 默认成功码为 Nest 的 201，PATCH/GET 为 200。需要分页的业务列表 `page` 为正整数、`pageSize` 为 1–100。

## 身份级端点

| 方法 / 路径 | 输入 | 输出 / 规则 |
|---|---|---|
| POST /saas/auth/register | email、name、password | 返回 id/email/name 并设置会话 Cookie；需 ALLOW_REGISTRATION=true |
| POST /saas/auth/login | email、password | 返回 id/email/name 并设置会话 Cookie |
| POST /saas/auth/logout | 无 | 撤销当前 session；清除 Cookie |
| GET /saas/me | 无组织头 | `{ user, memberships }`；不含密码哈希或 token |
| POST /saas/organizations | `{name}`，无组织头 | 新 Organization；创建者角色 OWNER |

注册不会自动创建一个组织，空账号需要在工作台创建，或被管理员按用户 ID 添加。创建组织不接受客户端指定 owner、plan 或配额。

示例：

```http
POST /api/v1/saas/organizations
Content-Type: application/json
Cookie: invoiceflow_session=<opaque token>

{"name":"Tokyo Finance"}
```

## 组织管理端点

| 方法 / 路径 | 角色 | 请求 / 结果 |
|---|---|---|
| GET /saas/members | OWNER / ADMIN | 当前组织的成员，包含公开用户 id/name/email |
| POST /saas/members | OWNER / ADMIN | `{userId,role}`，role 仅 ADMIN/REVIEWER/UPLOADER/VIEWER；不可自行创建未注册账号 |
| PATCH /saas/members/:id | OWNER / ADMIN | `{role?,active?}`；保护 OWNER、自身权限和席位容量 |
| GET /saas/usage | 任意有效成员 | organization、savedDocuments、storageBytes、activeMembers、billing=not_connected |
| GET /saas/audit | OWNER / ADMIN | 当前组织最新一百条审计事件 |

已停用成员仍保留历史；重新添加可恢复原成员关系，但会重新检查席位。停用后的既有 session 不能继续访问该组织，仍可访问它在其他组织的有效成员关系。

首版不是邮件邀请：管理员应从同事获得其登录后显示的 UUID，核对姓名/账号后添加。后续 Invitation 需要不可逆 tokenHash、指定组织/邮箱/角色/过期、单次接受、撤销和邮箱所有权验证，不得仅凭前端提交邮箱自动加入。

## 财务业务接口

既有路由保持，增加组织和角色校验：

| 方法 / 路径 | 关键行为 |
|---|---|
| POST /documents/upload | 单文件 multipart `file`；最大 10MB；组织内 SHA256 去重；容量受限 |
| GET /documents | 当前组织列表；含 vendor/total/currency/documentType |
| GET /documents/:id | 当前组织详情，包含字段、行项目、校验、日志和复核任务 |
| GET /documents/:id/file | 组织授权后返回原始字节；私有存储不直连公开 |
| DELETE /documents/:id | OWNER / ADMIN；删除当前组织文档并审计 |
| POST /documents/:id/extract | 上传角色以上；只认领 uploaded/error |
| POST /documents/:id/validate | REVIEWER 以上；仅 extracted/needs_review，版本冲突 409 |
| GET /documents/:id/validation | 父关系过滤的结果列表；外组织资源返回空列表 |
| GET /documents/:id/export?format=json\|csv | 单文档导出 |
| GET /documents/export?format=json\|csv&status=... | 当前组织批量导出，不能跨组织 |
| GET /review/queue | 当前组织 pending 任务 |
| GET /review/:taskId | 当前组织任务详情 |
| POST /review/:taskId/corrections | `{corrections:[{fieldName,correctedValue}]}`；原值由数据库读取 |
| PATCH /review/:taskId | `{resolution:"approved"\|"corrected"\|"rejected"}`；操作者取会话身份 |

XLSX 尚未实现，返回 400。JSON/CSV 导出成功不代表字段真实性或税务合规。

## 新增接口审查清单

1. 该路由是身份级还是组织级？角色是否在服务端检查？大小写路径是否一致？
2. 任何 Document 查询是否调用 documentWhere？ReviewTask 是否调用 reviewWhere 或通过已授权父文档？
3. 是否在返回前校验父资源？原文/附件/子资源是否绕过作用域？
4. 批量查询、count、aggregate、export 是否同样过滤组织？
5. 审计 actor 是否来自认证上下文，而不是 body？输出是否含 passwordHash/token？
6. 新增数据库约束是否仍允许跨组织同原件？是否有 A/B 两组织测试？
7. 后台任务是否持久携带组织 ID，且缺上下文时拒绝执行？
