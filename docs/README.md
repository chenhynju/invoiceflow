# InvoiceFlow 工程文档导航

给接手开发的人：先读设计，再按开发手册运行隔离环境，最后对照验收记录确认真实范围。

最新：[2026-10-28 OCR 发布记录](OCR-RELEASE-2026-10-28.md)。生产 API 已接入本地 OCR；前端发布状态见该记录。

1. [SaaS 详细设计](SAAS-DESIGN.md)：业务旅程、TeamSpace 参考、组件、模型、权限和事务。
2. [开发与部署迁移手册](DEVELOPMENT.md)：实际代码链路、启动、扩展、排障和发布回滚。
3. [API 契约](SAAS-API.md)：认证、组织头、成员、容量与财务功能接口。
4. [日韩新票据设计](APAC-INVOICES.md)：一手资料、样例性质、当前支持和国家插件。
5. [SaaS 验收记录](SAAS-VERIFICATION.md)：跨租户、角色、迁移、24 样例与浏览器证据。
6. [公开样例来源与哈希](public-samples-manifest.json)、[独立字段预期](public-samples-expected.json)。
7. [发票文件测试方案](INVOICE-FILE-TEST-PLAN.md)、[2026-10-27 PDF/图片实测](FILE-TRIAL-2026-10-27.md)：线上 OCR 缺口、独立参考文本与验真边界。

历史记录：[首次 review](REVIEW.md)、[边界 review](BOUNDARY-REVIEW.md)、[上轮续作](CONTINUATION-2026-10-16.md)、[原线上部署验收](VERIFICATION.md)。历史“未实现”描述需要结合最新设计阅读；历史线上通过不等于本轮 SaaS 已上线。
