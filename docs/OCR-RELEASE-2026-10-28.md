# 本地 OCR 发布记录：2026-10-28

应用代码提交 `c8804e2` 已推送私有 GitHub main。API 已切换至腾讯云的原生 `invoiceflow-native.service`，发布目录 `/opt/native-apps/invoiceflow/releases/20261028-ocr`。当前服务器已于此前改为原生运行，本次没有重新启用旧 Docker 容器。

## 实现

- 非 mock 的本地 Tesseract 5 + Poppler + Pillow，提供 PDF、PNG/JPEG、WebP、BMP、TIFF 的视觉文字识别，英/简中/日/韩模型。文件不发送至第三方 OCR。
- 保存 `Document.rawText` 和 extractionMetadata，详情 API、JSON 导出返回全文及页级文字层、视觉 OCR、旋转和质量警告；真实性始终明确为 `not_verified`。
- PDF 文字层和视觉金额不一致时提示 `TEXT_VISUAL_CONFLICT`。识别原文采用可见内容的 OCR，保留文字层供对照。字段为保守规则候选，不保证国家票制或行项目完整性。
- 10 MiB、10 页/帧、2000 万像素限制；真实解码检查；进程超时、输出/文本限制、单任务并发、最多 4 个活动/等待任务、进程组终止及临时文件清理。
- systemd 限制 1 GiB 内存、100% 单核 CPU、96 tasks、192 MiB 私有临时文件系统，非 root，ProtectSystem/ProtectHome/NoNewPrivileges；只允许写本项目数据目录。
- 错误文档可通过 `POST /api/v1/documents/:id/retry` 重试。既有成功/人工终态不允许此重试接口覆盖。
- 前端源码包含识别原文、TXT 下载、失败重试和“真实性未验证”说明；**Vercel 新前端已发布**：dpl_9Z8AmWq5fLEvah41JijsNwCEFhG7，生产域名返回 200，实际客户端资源包含新功能。

## 验证证据

API/前端构建、TypeScript、XML 安全、边界、存储/复核/导出、金额显示、SQLite 并发回归、合成旧数据迁移测试通过。Windows Prisma CLI 对隔离数据库初始化报 schema-engine error，改用 Python 应用已提交 SQL 后，并发测试通过；Linux 上真实 Prisma migrate deploy 另有成功证据。

真实 Linux OCR 验收共 36 个文件：冻结语料 33 个，追加双页压缩 TIFF、11 帧超限 TIFF、2500 万像素 PNG。清晰样本指定金额、空白负例、损坏/密码/大小/类型拒绝、隐藏文字冲突断言通过。原始未压缩双页 TIFF 超过 10 MiB，应拒绝；压缩版本正常处理两页。旋转样本本轮金额命中；低清样本仍误读并标记低质量，不能宣称 OCR 全部准确。公开示例未逐字标注，不能计算准确率。

本机证据 `artifacts/ocr-native-acceptance-20261028.json`；生产实测 `artifacts/ocr-live-20261028.json` 和 `artifacts/live-ocr-*.txt`。生产测试包含文字/扫描 PDF、PNG、中文、文字层冲突、压缩 TIFF；逐项检查全文、JSON 导出、原件字节以及未验真状态；损坏/伪装/加密文件应在上传时 400 拒绝。最终以这些 JSON 的实际完成行数为准。

未执行：新前端生产按钮点击验收（浏览器控制超时，已完成 HTTP/生产 JS 资源验收）、真实性权威查验、可信签名验证、恶意文件沙箱攻防及长期负载验收。SaaS 保持关闭，保留既有 Basic 入口及 API key。没有创建任何生产账号或自动授予旧数据权限。

## 数据迁移与恢复

演练备份在 `/opt/native-apps/invoiceflow/backups/20261028-ocr-rehearsal`；实际停写切换前快照在 `20261028-ocr-cutover`。均保留 SQLite 副本、uploads 归档、原 systemd unit 与原环境文件，仅存服务器私有目录，不提交 Git。

迁移前 15 份文档、44 个字段、8 行项目、36 个校验、4 个复核任务、2 条修正和 96 个处理日志的所有既有列摘要在迁移后完全一致；外键及 integrity_check 通过。旧数据归入无成员的 legacy 组织，未默认授权任何账号。生产样本重试之后会产生测试范围内的新日志/文本和复核状态，不能再拿全库摘要与停写前直接比较。

失败恢复必须先停止服务：恢复同一切换点数据库与上传文件（保留切换后新数据副本），恢复原环境文件、原 unit/移走本轮 drop-in，再 daemon-reload/start；旧代码不能写已经迁移的新库。不要删除这些备份或旧代码目录。

注意 systemd 的 EnvironmentFile 覆盖 Environment：生产 `/etc/invoiceflow-native.env` 中 OCR_PROVIDER 已更新为 local，原配置有私有备份。单独复制示例 drop-in 不能覆盖环境文件中的 disabled。使用 `deploy/database_snapshot.py` 比对迁移时数据，勿打印凭据。

## Vercel 发布与 403 排障

线上验收已完整完成 9 项：6 个有效文件返回非空全文、正确示例金额、JSON 全文及一致原件，均进入 needs_review；3 个损坏/伪装/加密文件返回 400。原人工复核文档仍为 approved，Reviewed vendor 保持不变。

本次脚本直接读取了过期 access token，Vercel 返回 403 invalidToken；运行 Vercel CLI whoami 后自动刷新凭据，重新发布成功。不要反复用旧 token 重试；先通过 CLI 刷新，再读取新凭据或直接使用 CLI 发布。其他 403 需要检查团队权限/部署访问保护，不能一概归因于登录。

生产域名 HTTP 200，客户端 JS 中识别原文、下载识别文本、重新识别、真实性未验证均命中；同源 API 全文为 253 字符。记录在 artifacts/ocr-frontend-20261028.json。未执行浏览器按钮点击。账号保护、API 地址、API key 与 DNS 均保留。
