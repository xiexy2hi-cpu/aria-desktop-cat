# Aria 小猫咪 · Windows 桌面宠物

Aria 是一只住在任务栏上方的小猫。它会溜达、打盹、扑蝶，也可以把你的一次摸摸变成发给远方那只桌面猫的「贴贴」信号。

**[下载 Aria 免费测试版（Windows x64）](https://github.com/xiexy2hi-cpu/aria-desktop-cat/releases/latest)**

## 从安装到第一次贴贴

1. 打开上面的发布页，在 **Assets（资源）** 中下载 `Aria-DesktopCat-<版本>-Setup.exe` 并运行。不要下载 `Source code` 或 `latest.yml`。
2. 安装并启动后，左键点一下猫可以摸摸。双击桌面快捷方式或任务栏右下角的 Aria 托盘图标打开设置，顶部显示当前版本。想暂时收起或唤回猫，可以用设置里的「显示 / 隐藏」或右键托盘菜单。
3. 两台电脑都安装最新版，双击托盘 Aria 图标 → **跨国贴贴**。一方选 **邀请 TA → 生成邀请 → 复制完整邀请**，另一方选 **我有邀请码**，粘贴后点 **加入配对**。配对清单会显示双方状态。两台新版都在线时，可从清单发一次免费的 **测试贴贴**（每台配对设备各一次），普通贴贴会在猫旁提示送达状态。

日常桌面陪伴不需要配对。新配对的两台设备共享 10 次贴贴体验，只有送达才扣次；离线不会扣次数，也不会补发。想退出时，右键托盘图标 → **退出**。

**已经装过？** 右键托盘图标 → **检查更新**；也可以从发布页下载最新版安装包。自动更新出问题时，先用安装包更新；如果还不行，可以[反馈安装、更新或贴贴问题](https://github.com/xiexy2hi-cpu/aria-desktop-cat/issues/new?template=bug-report.yml)。请不要公开完整邀请、配对码或解锁码。

## 从源码运行（开发者）

在 Windows 上安装 Node.js 后，在仓库目录执行：

```powershell
npm ci
npm start
```

日常使用请下载上面的安装包，无需 Node.js 或手动运行 `启动.vbs`。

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
- 按住拖动：把猫拎起来，爪子自然垂下，左右拖时身体跟着摆。松手后落回任务栏上方，不回弹

### 跨设备贴贴

在设置中开启「跨国贴贴」，生成邀请并把完整邀请发给另一位 Aria 用户；对方输入邀请即可配对。每对设备共享 10 次免费互通，只有对方在线且成功收到信号时才扣一次；解除配对后再次使用原来的两台设备，次数仍会保留。输入永久解锁码后，这对设备可不限次数互通。对方在线时会显示贴贴反应；离线事件不会排队。

### 配对解锁码

当前免费版支持两种永久解锁方式：输入公开的永久免费体验码，或在收款后向用户发放一次性付费码。解锁状态由 Cloudflare 服务端保存，并同步到这对设备。

付费码采用人工签发，项目不包含支付平台或自动售码。服务部署者先在本机运行 `scripts/setup-license-admin.ps1` 配置 Cloudflare 管理密钥，然后在确认收款后运行 `scripts/create-license-code.ps1`；新码只显示一次，交给对应购买者使用。管理密钥的本机副本使用当前 Windows 账户的 DPAPI 加密，保存在被 Git 忽略的 `.local/` 目录。

服务端管理接口要求 `ADMIN_CODE_SECRET` Cloudflare Secret；请勿把该密钥或买家的一次性码提交到仓库或公开宣传内容。

## 技术说明

- Electron 33 + Three.js r170，全屏透明置顶窗口（`type: 'toolbar'`，不进 Alt+Tab）
- 外观是**图片帧**（`renderer/catFrames.js`）：从 `assets/` 读取 24 张透明 PNG，按行为状态切帧
- 素材规格：1024×1024、透明底、脚底基准线在 92%（y=940）、统一朝右（向左移动时水平镜像）
- 帧映射：sit_1/2（待机/眨眼）· walk_1..4 · sleep_1/2（呼吸）· eat_1..3 · groom_1..3 · stretch_1/2 · pet_1/2 · pounce_1..3（蹲伏/腾空/落地）· cuddle_1/2（贴贴）· drag_1（被拎起）
- 加载时缩到 512×512 再上传显存（屏幕上约 80px，512 足够，24 张共约 24MB）
- 换外观只需替换 `assets/` 里的同名 PNG，不用改代码
- 体型单位：`renderer/app.js` 里 `PPU_BASE = 66`（每世界单位像素），整猫约 80 px 高
- 行为逻辑在 `renderer/behavior.js`，音效是 WebAudio 现场合成（`renderer/audio.js`）
- 旧的三套程序化建模（`catSDF.js` / `catInk.js` / `cat2d.js`）保留在目录里但已不引用，可删

## 已知限制

- 未做「全屏应用自动隐藏」：看全屏视频/玩游戏时猫仍在最上层（可托盘手动隐藏）
- 声音是合成音，不如采样音效真实
- 只在单显示器、Windows 11、125% 缩放下实测过；多显示器会跟随主屏工作区

## 自动更新

安装版启动 15 秒后自动检查一次，之后每 4 小时一次。发现新版本后后台下载（差量更新不可用时会下载完整安装包），完成后弹系统通知；托盘菜单出现「重启以更新到 vX」，设置窗口显示进度和「重启安装」按钮。用户不点也没关系：下次正常退出时会静默装上。

发布源在 `package.json` 的 `build.publish`，**发布前必须改成你的仓库**：

```json
"publish": [
  { "provider": "github", "owner": "你的GitHub用户名", "repo": "aria-desktop-cat" }
]
```

发版流程：

1. 同步更新 `package.json` 和 `package-lock.json` 的版本，例如执行 `npm version <版本> --no-git-tag-version`。
2. 在 GitHub Actions 手动运行 [Validate Windows installer](https://github.com/xiexy2hi-cpu/aria-desktop-cat/actions/workflows/validate-windows-release.yml)，选择候选版本所在分支。它会检查完整安装包、差量文件和更新清单，并在 Windows 上安装、启动，不会自动发布。仅在需要临时取包时勾选 `keep_artifact`，产物保留一天。
3. 验证通过后，在 GitHub 建对应版本号的 Release，上传同一次构建生成的 **三个文件**：
   - `dist/Aria-DesktopCat-<版本>-Setup.exe`
   - `dist/Aria-DesktopCat-<版本>-Setup.exe.blockmap`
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

`ARIA_UPDATE_URL` 是供安装版联调使用的更新源覆盖变量；普通安装和更新无需设置。

## 许可 License

当前公开版本是免费的非商业测试版，没有试用期限。代码与素材分开授权；使用、修改或分享时请遵守各自许可：

| 范围 | 许可 | 说明 |
| --- | --- | --- |
| 源代码 | [PolyForm Noncommercial 1.0.0](LICENSE) | 个人学习、研究、非营利使用；不得用于商业目的 |
| 美术素材（`assets/`） | [CC BY-NC 4.0](assets/LICENSE.md) | 非商业使用，分享时需署名并链接许可 |
| 第三方依赖 | 见 [NOTICE.md](NOTICE.md) | Electron、Three.js 等均为 MIT |

你可以在遵守许可和署名要求的前提下，向他人分享免费测试版。不得售卖、收费、广告变现或将当前版本作为商业产品分发。

如未来推出商业版，将使用单独的商业授权说明；这不会撤销已按当前许可取得的免费测试版使用权。AI 生成内容的权利范围可能因地区法律及具体的人类创作贡献而异，详见 [素材授权说明](assets/LICENSE.md)。
