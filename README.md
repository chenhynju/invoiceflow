# InvoiceFlow

结构化发票解析、校验、人工复核和导出。当前真实支持 XML 结构化解析；未接入真实 OCR 的 PDF/图片返回明确处理失败，生产环境禁止模拟识别。

本地版本已新增可选多租户 SaaS：账号、组织切换、成员角色、票据隔离、容量和审计。当前线上版本仍是此前的单用户版本；本轮没有迁移生产数据库。

## 人类开发者文档

- [详细设计](docs/SAAS-DESIGN.md)：TeamSpace 参考、架构、模型、权限、状态与取舍。
- [开发与迁移手册](docs/DEVELOPMENT.md)：真实代码链路、本地启动、扩展方法、测试和发布顺序。
- [API 契约](docs/SAAS-API.md)：登录、组织、成员、用量和财务接口。
- [日韩新票据适配](docs/APAC-INVOICES.md)：官方样例、能力边界与国家插件设计。
- [本轮验收](docs/SAAS-VERIFICATION.md)：24 份样例、跨租户拒绝测试与浏览器结果。

## 本地运行

Node.js 22，pnpm 12.4.2。

```powershell
pnpm install --frozen-lockfile
if (!(Test-Path apps/api/.env)) { Copy-Item .env.example apps/api/.env }
pnpm db:generate
pnpm db:deploy
pnpm --filter @invoiceflow/shared build
pnpm dev:api
pnpm dev:web
```

前端 http://localhost:3001 通过同源 `/api/v1` 访问 API。数据库、上传文件、凭据和构建产物不进入 Git。

## 验证

```powershell
pnpm test:regression
node scripts/integration.cjs
```

HTTP 集成测试默认指向独立的 3180 端口，务必使用测试数据库。测试上传会写入文档，不能指向真实用户数据。

## 部署

Vercel 前端项目 `purelamp/invoiceflow`；腾讯云独立 Docker API，端口 127.0.0.1:3170，独立持久卷，512MB 内存上限。详见 deploy/compose.yml。

旧单用户模式的生产前端必须设置 ACCESS_USERNAME、ACCESS_PASSWORD、API_ACCESS_KEY 和 HTTPS API_INTERNAL_URL。API 使用相同 API_ACCESS_KEY。SaaS 模式需协调两端 SAAS_ENABLED=true 并先完成数据迁移，用户改用会话登录，服务间 key 继续保留；详见开发手册。

数据库采用 SQLite 单实例部署，不支持水平扩容。备份需同时保留数据库和上传目录；不能直接复制其他应用数据库或复用它们的卷。后端使用 Caddy HTTPS 入口，不能直接暴露 3170。

## 功能边界

- XML parser 为字段提取器，不是税务真实性或电子签名认证工具。
- 感知哈希、VIES 在线核验、真实 OCR、XLSX 导出尚未实现。
- 提取目前在单 API 进程中执行，无持久队列；进程中断时处理任务需要恢复。
- 人工修正保留审计并由审核人决定通过；没有宣称修正会自动获得正确率证明。
- 金额目前为 Float，涉及结算前需迁移精确金额模型。
- SaaS 首版已实现应用层租户隔离和固定角色；邮件验证、邮件邀请、付费订阅与 PostgreSQL RLS 尚未实现。

## Current production

Frontend: https://invoiceflow.purelamp.uk (Vercel purelamp/invoiceflow).
Backend: https://api.invoiceflow.purelamp.uk (Caddy -> 127.0.0.1:3170 -> independent Docker API).
Server release directory: /opt/invoiceflow/releases/dc4470f; data volume: invoiceflow_invoiceflow-data.
Access credentials are stored only in local ignored data/production-access.local.md and the authorized production environment, never in source control.

Public HTTPS business acceptance passed; see docs/VERIFICATION.md for the exact boundary. PDF/image OCR remains disabled until a real provider is configured.
