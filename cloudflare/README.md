# Aria 贴贴中继

这是两位 Aria 用户之间的轻量事件中继。对方不需要 Cloudflare 或 GitHub 账号；安装带贴贴功能的 Aria 后，粘贴邀请即可配对。Worker 不存储贴贴事件；配对表只保存设备令牌的 SHA-256 摘要。

邀请码由 128 位随机数生成，使用易读的 Base32 字符并分组显示；单次有效，72 小时（3 天）后过期。发起方可以重新生成邀请，旧码会立即失效。邀请文本在本机安全存储中加密保留，关闭再打开设置页仍可复制；配对完成后自动清除。解除配对会同时让两台设备的令牌失效。

## 部署

在已登录 Cloudflare 的电脑上，从项目根目录运行：

```powershell
npx wrangler login --scopes account:read user:read workers_scripts:write
npx wrangler deploy --config cloudflare/wrangler.toml
```

需在 Cloudflare 私有 Secret 中设置 `TRIAL_UNLOCK_CODE`；缺失时不授予免费永久解锁。轮换只影响尚未兑换的旧码，已兑换权益仍保留。禁止将实际码写入任何版本库或构建产物。线上部署时保留既有匿名统计、绑定和数据库，不要直接用旧版 Worker 覆盖线上增强版本。

当前部署地址：`https://aria-cuddle-relay.xiexy2hi.workers.dev`。用浏览器打开该地址后加 `/health`，应返回 `{"ok":true}`。

## 配对

1. 两台电脑都安装带贴贴功能的 Aria。
2. 一方在设置里点“生成邀请”，点“复制完整邀请”，再把文本私下发给对方。
3. 对方粘贴完整邀请或只粘贴配对码，点“加入配对”。双方保持 Aria 联网运行即可即时收到信号。
4. 邀请过期后，发起方点“重新生成邀请”；配对完成后双方都可以随时解除配对并重新邀请。

邀请只包含 Worker 地址和一次性随机码。设备令牌由 Windows 安全存储加密保存，不会显示在设置页。离线期间发送的贴贴不会排队，避免上线后出现过时动画。
