# 宝可梦私人入口

- 源码及构建留在私有 PokemonBattle repo。公开 Pages 仅发布 `pokemon-battle/` 登录壳、独立 worker、同步代码与 manifest，不发布游戏文件。压缩游戏包通过本机管理员脚本写入 `households/{id}/pokemonBattle/release`；经 Firebase 验证的成员可读，客户端无法写入。每个成员仅能读写自己的存档，版本单调递增。
- 发版：PokemonBattle `npm run build` 后 `node scripts/pack-release.mjs <私有临时JSON>`，FamilyHub `node scripts/publish-pokemon-release.mjs <私有临时JSON>`。发版前后均校验未登录不能读版本。不要把临时 JSON、游戏资产或凭证加入公开 repo。
- 游戏包经 SHA-256 校验，使用独立 `/pokemon-battle/` scope 与 CacheStorage。初次登录下载，版本变更才重取；断网冷启动读取手机本机包。已安装离线包不能远程撤回，页面可主动移除包且不删除存档。原 FamilyHub 通知 worker 不变，不缓存家庭数据。
- 存档在手机本地即时落盘，联网按 UID 云同步；两端不同进度显式选取，丢弃版本本机备份。需要同一个家庭 Google 账号，电脑也用同一 HTTPS 入口；旧 127.0.0.1 浏览器存档不会自动迁移。未登录的缓存版本只支持离线单机。
- 全量发布门禁 `corepack pnpm run verify`；实际 iPhone 主屏幕与离线实测仍需用户验证。
