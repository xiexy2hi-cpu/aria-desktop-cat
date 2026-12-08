# Aria小猫咪 Desktop Cat

Windows 桌面宠物：一只圆润卡通的狸花加白猫，常驻在任务栏上方，按真实猫的作息在桌面上溜达、休息、吃饭、跑酷、扑蝶。

## 运行

双击 **`启动.vbs`**（无黑窗）。

或命令行：

```powershell
cd C:\Users\HUAWEI\Documents\desktop-cat
.\node_modules\electron\dist\electron.exe .
```

关闭：右键托盘图标 → 退出。窗口本身是点击穿透的，正常点不穿它。

## 托盘菜单

| 项目 | 说明 |
|---|---|
| 显示 / 隐藏 | 暂时收起猫 |
| 摸摸 | 触发一次摸摸反应 |
| 喂饭 | 放下一小碗饭，猫会过来吃 |
| 扑蝶 | 强制触发一次扑蝶（静默时段会忽略） |
| 睡觉 | 让它立刻去睡 |
| 大小 0.8 / 1 / 1.25 | 体型缩放 |
| 静音 | 关掉所有合成音效 |
| 今晚熬夜一次 | 当晚不进入 23:00 静默，仅生效一次 |
| 退出 | 完全关闭 |

设置保存在 `%APPDATA%\desktop-cat\settings.json`，重启后保留。

## 作息表

| 时间 | 行为 |
|---|---|
| 06:30 | 自动醒 |
| 07:00–09:00 | 早餐、理毛 |
| 09:00–11:00 | 巡游（可能扑蝶） |
| 11:00–14:00 | 午睡 |
| 14:00–17:00 | 半醒、伸懒腰（可能扑蝶） |
| 17:00–19:00 | 晚餐 |
| 19:00–21:00 | 跑酷高峰 |
| 21:00–23:00 | 舔毛、陪坐 |
| 23:00–06:30 | **静默**：只保留呼吸与尾巴微动，窗口透明度 55%，鼠标悬停也不响应 |

## 交互

- 鼠标移到猫身上：窗口临时变成可点击（其余区域仍然穿透，不影响正常办公）
- 左键点猫：摸摸，有爱心与呼噜
- 双击猫：触发贴贴动画
- 按住拖动：把猫拎起来，松手会自由落体回到任务栏，落地有挤压回弹

### 跨设备贴贴

在设置中开启「跨国贴贴」，生成邀请并把完整邀请发给另一位 Aria 用户；对方输入邀请即可配对。配对后，摸猫会通知对方，对方在线时会显示贴贴反应；离线事件不会排队。

## 技术说明

- Electron 33 + Three.js r170，全屏透明置顶窗口（`type: 'toolbar'`，不进 Alt+Tab）
- 外观是**图片帧**（`renderer/catFrames.js`）：从 `assets/` 读取 23 张透明 PNG，按行为状态切帧
- 素材规格：1024×1024、透明底、脚底基准线在 92%（y=940）、统一朝右（向左移动时水平镜像）
- 帧映射：sit_1/2（待机/眨眼）· walk_1..4 · sleep_1/2（呼吸）· eat_1..3 · groom_1..3 · stretch_1/2 · pet_1/2 · pounce_1..3（蹲伏/腾空/落地）· cuddle_1/2（贴贴）
- 加载时缩到 512×512 再上传显存（屏幕上约 80px，512 足够，23 张共约 23MB）
- 换外观只需替换 `assets/` 里的同名 PNG，不用改代码
- 体型单位：`renderer/app.js` 里 `PPU_BASE = 66`（每世界单位像素），整猫约 80 px 高
- 行为逻辑在 `renderer/behavior.js`，音效是 WebAudio 现场合成（`renderer/audio.js`）
- 旧的三套程序化建模（`catSDF.js` / `catInk.js` / `cat2d.js`）保留在目录里但已不引用，可删

## 已知限制

- 未做「全屏应用自动隐藏」：看全屏视频/玩游戏时猫仍在最上层（可托盘手动隐藏）
- 未做开机自启
- 声音是合成音，不如采样音效真实
- 只在单显示器、Windows 11、125% 缩放下实测过；多显示器会跟随主屏工作区

## 自动更新

安装版启动 15 秒后自动检查一次，之后每 4 小时一次。发现新版本后台下载（带 blockmap，只下差量），完成后弹系统通知；托盘菜单出现「重启以更新到 vX」，设置窗口显示进度和「重启安装」按钮。用户不点也没关系：下次正常退出时会静默装上。

发布源在 `package.json` 的 `build.publish`，**发布前必须改成你的仓库**：

```json
"publish": [
  { "provider": "github", "owner": "你的GitHub用户名", "repo": "aria-desktop-cat" }
]
```

发版流程：

1. 改 `package.json` 的 `version`
2. `npm run dist`
3. 在 GitHub 建对应版本号的 Release，上传 **两个文件**：
   - `dist/Aria-DesktopCat-<版本>-Setup.exe`
   - `dist/latest.yml`

`latest.yml` 不能漏。客户端靠它比对版本、校验 sha512；缺了它，装了新包的用户也会一直显示"已是最新"。

本地验证更新链路（不需要 GitHub）：

```powershell
# 1. 改版本号打包到另一个目录：npx electron-builder --win nsis --x64 --config.directories.output=dist-update
# 2. 起本地源
python -m http.server 8765 --directory dist-update
# 3. 用覆盖源启动已安装的旧版本
$env:ARIA_UPDATE_URL = "http://127.0.0.1:8765"; "$env:LOCALAPPDATA\Programs\Aria\Aria.exe"
```

`ARIA_UPDATE_URL` 只用于调试，正常安装版不读这个变量。

## 许可 License

本项目**禁止商业使用**，代码与素材分开授权：

| 范围 | 许可 | 说明 |
| --- | --- | --- |
| 源代码 | [PolyForm Noncommercial 1.0.0](LICENSE) | 个人学习、研究、非营利使用；不得用于商业目的 |
| 美术素材（`assets/`） | [CC BY-NC 4.0](assets/LICENSE.md) | 需署名，禁止商用 |
| 第三方依赖 | 见 [NOTICE.md](NOTICE.md) | Electron、Three.js 等均为 MIT |

商用授权请联系项目维护者。fork 后请更换名称与角色形象，避免与原项目混淆。
