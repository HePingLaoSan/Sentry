# Sentry

运行在 macOS 上的本地摄像头哨兵应用。检测画面变化，识别已录入的主人，对陌生人、未知人员或异常变化保存事件录像，支持历史回放、关键时刻跳转和事件管理。

基于 Electron、React 和 TypeScript。当前版本为 `0.1.0`，主要验证平台为 Apple Silicon Mac。**项目仍处于开发与验收阶段，尚未完成正式签名、公证及全部真人场景验收。**

## 功能

- **本地监控**：使用接入 Mac 的一个摄像头，画面变化后在本机分析人脸和人物。
- **主人识别**：支持主人脸录入、替换和删除；仅在所有检测到的人物均与主人唯一匹配时忽略变化。陌生人、额外身体或无法确认身份时保守记录。
- **事件录像**：暖机完成后保留约 30 秒前置录像；默认首次触发后至少录制 60 秒，持续活动会延长，最后活动后安静约 30 秒结束。新事件保存为无音轨 H.264 MP4，兼容旧 WebM。
- **哨兵历史**：缩略图、首次触发及后续活动标记、点击跳转、视频回放和 MP4 导出。事件列表独立滚动，回放区保持可见。
- **事件管理**：单条、批量删除和清空历史，操作前确认范围；默认保留 7 天，可调整为 1～365 天。
- **设置与状态**：通知、提示音、30～600 秒后录制时长、登录启动，以及摄像头、授权和可用存储状态。
- **菜单栏运行**：仅在 macOS 顶部菜单栏显示入口，Dock 不显示图标；可从菜单栏布防、撤防、打开窗口和退出。关闭主窗口后继续运行。

## 环境要求

- macOS；当前打包与运行验证主要覆盖 Apple Silicon（arm64）。Intel Mac 尚未完成同等验收。
- Node.js **22.18.0 或更新版本**及 npm。
- 一个可用摄像头，并允许应用访问摄像头。
- 首次安装依赖需要网络；模型权重和 WASM 已包含在仓库中，运行时在本地加载。

## 开发启动

```bash
git clone https://github.com/HePingLaoSan/Sentry.git
cd Sentry
npm ci
npm run dev
```

启动后等待摄像头与模型就绪，录入主人脸，再点击「开启哨兵」。前置录像状态达到 30 秒后，后续事件才具有完整前置片段；启动不足 30 秒时只保留已有缓存。

默认关闭窗口会隐藏到菜单栏；需要停止应用时，从菜单栏选择「退出 Sentry」或使用界面的退出按钮。

## 常用命令

| 命令 | 用途 |
|---|---|
| `npm ci` | 按锁文件安装依赖 |
| `npm run dev` | 开发运行 |
| `npx tsc --noEmit` | 类型检查 |
| `npm test` | 自动化测试 |
| `npm run build` | 构建主进程、preload 和界面 |
| `npm run preview` | 运行已构建版本 |
| `npm run dist` | 生成本机 macOS arm64 调试应用 |

## 本机构建与分发状态

```bash
npm run dist
open dist/mac-arm64/Sentry.app
```

构建产物位于 `dist/`，不提交到 Git。当前脚本使用 ad-hoc 本地签名，不启用 hardened runtime；这只能用于本地调试，不代表 Developer ID 签名、公证或 Gatekeeper 已通过。正式分发需要使用有效 Developer ID、启用 hardened runtime、完成公证和目标 Mac 验收。

**当前本机 FFmpeg 不可作为发布包直接分发。** `ffmpeg-static` 安装的实际二进制检查发现 `--enable-nonfree`，其 `ffmpeg -L` 明确声明不可再分发。仓库不包含该二进制或 `.app`。发布应用前必须替换为满足再分发许可的 FFmpeg 构建，并核对对应许可证、源码与分发要求；仅添加项目 MIT License 或完成 Apple 签名不能解决此项。详见 [第三方许可说明](THIRD_PARTY_NOTICES.md)。

## 数据与隐私

- 摄像头分析、模型推理、视频编码和主人脸比对均在本机完成；应用不提供视频/特征上传或远程访问功能，默认不录音。
- 打包应用数据位于 Electron `userData/sentry-data`；macOS 通常是 `~/Library/Application Support/Sentry/sentry-data/`。开发运行的目录可能不同。
- `events/` 保存录像与 PNG 缩略图，`events.json` 保存事件索引，`settings.json` 保存配置。
- `owner-face.bin` 保存经 macOS `safeStorage` 加密的主人脸特征；录入流程不保留原始人脸照片。事件截图和录像仍可能包含人脸，视频和缩略图并非加密存储。
- 删除事件会删除对应录像、缩略图和元数据；清除全部本地数据还会删除主人特征。导出到其他位置的文件需自行管理。
- 数据不属于源码，不应提交到仓库；勿在 GitHub Issue 中附上真实人脸特征、私人录像或系统凭据。

## 已知限制与验收

- 人脸和人物检测可能误判，低光、遮挡、侧身或背对镜头仍需真人验证；本应用不能保证识别或记录每一次活动。
- 保存失败时自动撤防，原片段暂存内存并可重试；强制终止进程或断电可能丢失尚未落盘的片段。正常退出会等待保存，持续失败时保持应用打开。
- 保存积压达到两条时会撤防以限制待保存片段增长；暖机不足时没有完整 30 秒前置录像。
- 睡眠期间无法保证持续采集；系统通知、声音与登录启动受到系统设置影响，实际行为仍需现场验收。
- 历史自动化通过不等于全部产品验收通过。剩余真人、权限、实际登录、通知声音、签名分发及日常库异常核对，按下列文档保留状态。

| 文档 | 内容 |
|---|---|
| [需求](docs/requirements.md) | 当前产品范围与默认规则 |
| [验收标准](docs/acceptance.md) | 编号标准与通过条件 |
| [逐项审计](docs/acceptance-audit.md) | 已有证据和未完成项 |
| [验收记录](docs/acceptance-results.md) | 实际检查、修复与运行记录 |
| [需求对照](docs/requirements-traceability.md) | 需求到实现与验收的映射 |
| [现场验收](docs/manual-acceptance.md) | 真人和系统场景操作步骤 |

## 项目结构

```text
src/main/              Electron 主进程、事件存储、编码与退出协调
src/preload/           界面与主进程之间的 IPC bridge
src/renderer/src/      React 界面、摄像头监控、人脸与人物检测
src/renderer/public/   随应用打包的本地模型和 WASM
src/shared/           共享类型、事件分类、时间轴与设置规则
tests/                 自动化回归测试
docs/                  需求、验收标准及证据
```

## 贡献

提交改动前运行 `npx tsc --noEmit`、`npm test` 和 `npm run build`。涉及摄像头、录制、菜单栏或窗口行为时，还需在隔离数据目录中执行相应 macOS 运行验收，避免删除或覆盖日常事件库。新增或替换模型应同步维护来源、许可证和完整性记录。

## 许可证

项目自有源码与文档采用 [MIT License](LICENSE)，版权归 Sentry 贡献者所有。第三方代码、模型、WASM 和视频处理程序按各自许可证授权，不因项目 MIT License 而重新授权。详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
