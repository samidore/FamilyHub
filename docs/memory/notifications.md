# 通知

## 现行决定
- 2026-11-19 — 用户：不升级 Firebase Blaze；推送必须免费，Firebase 保持 Spark。
- 2026-12-17 — 用户：改用 Cloudflare Workers 免费版（`workers/push/`）承载全部三种推送（餐单变动、紧急/晚间明日到期笔记、每晚 19:00 ET 提醒），浏览器 Web Push + VAPID 订阅方式不变；客户端写入后带 Firebase ID token 触发 Worker，由 Worker 验权并直读 RTDB 决定内容。

## 权威入口
现行三种通知、Worker 配置、安全边界与部署步骤见 [today-dashboard](../../docs/project/today-dashboard.md)。
