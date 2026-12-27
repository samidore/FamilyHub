# 项目记忆

面向家庭成员的私人家庭工具。现行仪表盘与推送设计见 [today-dashboard](../../docs/project/today-dashboard.md)。
记忆不保存家庭实时数据、账号或推送密钥；产品非目标按 canonical 文档。

- [notifications](notifications.md) — 免费推送的约束与 Cloudflare Workers 现行方案
- [appearance](appearance.md) — 深色只限看板页，专属知乎跟随系统

## 长期决定
- 2026-11-19 — 用户：家庭自行报名默认关闭；需要新增家庭成员时再由用户临时开启。登录与 displayName 规则以 database.rules.json 为准，不在记忆记录当前成员或线上状态。
- 2026-11-19 — 用户：本仓由 Lead 长期维护；批准范围内、验收通过的分支可直接合 main 并 push（触发网站部署），可安装开发与验收所需本机工具。该授权不延伸到其他仓或敏感操作。
