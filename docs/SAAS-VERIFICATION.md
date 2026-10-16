# SaaS 与日韩新样例验收记录

日期：2026-10-16。验证对象：本地工作树；所有数据库、账号、成员和上传操作都位于 `.test-runs` 的隔离环境，未连接生产数据。

## 已通过

| 层次 | 证据 | 实际覆盖 |
|---|---|---|
| API/Web TypeScript | 两个 tsconfig 类型检查 | 新会话/组织模型、业务作用域与 SaaS 页面 |
| Next.js 生产构建 | SAAS_ENABLED=true 的 next build | 编译、类型检查、10 个静态生成步骤完成，包含 login/workspace 路由 |
| XML 安全 | scripts/xml-security.cjs | DTD、畸形 XML、非法编码、体积/深度/节点数、命名空间伪装、重复字段、实体/CDATA、币种与非法行数字 |
| 规则边界 | scripts/boundary.cjs | 缺失/零金额、真实日历日期、空白必填、已结束文档不可重新校验 |
| 存储/复核/导出 | scripts/regression.cjs | 跨实例原文件持久化、路径穿越拒绝、修正结案、CSV 转义/公式/零值 |
| 真 SQLite 并发 | scripts/concurrency.cjs | 旧校验不能覆盖批准/修正、替换结果、复用任务、提取写入故障回滚 |
| 迁移 SQL | scripts/migration-smoke.py | 既有 Document/ExtractedField/storageKey 保留；回填 legacy；外键完整；不自动创建成员；跨租户同哈希可并存 |
| 多租户 HTTP | scripts/saas-integration.cjs | 见下一节；artifact 为 artifacts/saas-acceptance.json |
| 24 份公开资料 | scripts/public-samples.cjs + 认证后的 scripts/public-http.cjs | 19 XML 提取，5 PDF/PNG 明确不支持 OCR；19 份 XML 金额预期独立校验 |
| 货币展示 | scripts/money.cjs | EUR/SEK、零、负数、缺失币种与缺失金额 |
| 浏览器 | 内嵌浏览器 + 本机 Next/API | 登录、真实组织工作台、新建第二组织、组织切换与隔离用量 |

本轮受认证的公开样例 HTTP 扫描结果：14 approved、5 needs_review、5 error。approved 只是现有通用规则的路由结果，不能用作税务真实性、登记有效或合规率。

新增的日本/新加坡 6 XML 均能提取并与独立 header 金额预期一致。韩国没有原生结构化 XML 或真实 OCR 的通过证据，只有官方视觉资料的收集、上传与明确失败边界。

## 多租户拒绝测试细节

- 无 session 401；有 session 但没有选择组织 403；选择未加入组织 403。
- 不允许的 Origin 提交 403。
- A、B 两组织各自上传相同字节：得到不同 documentId；组织内重复上传返回 duplicate。
- A 的列表和批量导出不含 B 文档。
- A 读取 B 的详情、原文、单导出、手动提取、手动校验、删除返回 404。
- A 不能读取、修正或结案 B 的 ReviewTask；子校验列表通过父关系过滤返回空集合。
- VIEWER 可读，但上传、校验、修正、删除被拒绝；大小写路径变体也不能绕过。
- REVIEWER 能修正并结案；客户端伪造 assignedTo 被真实会话 userId 替代。
- UPLOADER 能提交上传/去重请求，但不能手动校验或结案。
- 停用成员后，同一 Cookie 下一请求不能访问该组织，仍可访问其其他有效组织。
- OWNER 不能被通用成员接口停用；多组织切换后查询各自空间。
- 文档和席位超限拒绝；两个并发上传竞争最后一个文档槽位，结果为一个 201、一个 403，库中仅一条。
- 组织审计不包含另一组织事件；me 不返回 passwordHash；数据库会话保存 tokenHash 而非原 token。
- logout 后原 Cookie 失效；disabled 用户的已有 session 被拒绝。

## 浏览器观察

以专用合成账号登录，工作台显示“亚太财务团队”、OWNER、成员管理、套餐说明和审计。随后通过界面创建“日韩业务验证组织”，该组织显示 0 / 100 文档；切回亚太财务团队后显示真实 24 / 100 文档、1 / 5 成员、10.67 MB 原文件存储。

组织切换发生整页重载，数据从新组织 API 重新读取。界面截图已在会话中展示。浏览器初始导航曾等待开发路由编译，路由就绪后重试成功。

## 未通过 / 未运行边界

- Windows 上 Prisma migrate deploy 返回 Schema engine error；本次没有 CLI 迁移成功证据。迁移 SQL 已在可丢弃 SQLite 库与合成旧数据上执行通过，不能据此替代 Linux/生产迁移演练。
- 没有修改生产数据库、初始化生产 SaaS 成员、开放生产注册或上线新 SaaS 版本。
- 没有真实 PDF/图片 OCR、韩国原生 XML、完整 PINT XSD/Schematron、当地登记系统在线核验或发票网络传输验收。
- 没有邮件发送/验证、密码恢复、SSO、邮件邀请、真实订阅付款、PostgreSQL RLS 或多副本共享限流。
- 没有生产备份恢复、负载、故障切换和持久队列恢复证明。
- 当前浏览器验证覆盖账号与组织工作台；本次全部新样例的上传/提取通过 HTTP 验证，不能写成“24 份均逐个通过浏览器上传”。

## 复现约束

按 DEVELOPMENT.md 启动专用数据库与 API。SaaS 集成脚本会注册合成用户并修改其权限、配额和 disabled 状态；不允许对生产运行。原始财务文件、会话 Cookie、演示密码和数据库不入 Git。

原始公开资料和来源清单必须保留 SHA256；HTTP XML 回归增加唯一尾部注释以强制新一轮解析，防止旧结果被去重逻辑复用。
