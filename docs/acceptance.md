# Sentry 首版验收标准

验收对象：Sentry macOS Electron 首版
验收日期：2026-10-30
验收平台：Apple Silicon macOS 26.6.2

## A. 构建与交付

| 编号 | 验收项 | 通过条件 | 证据 |
|---|---|---|---|
| A-01 | 依赖安装 | `npm install` 完成且无阻断错误 | package-lock.json |
| A-02 | TypeScript | `npx tsc --noEmit` 通过 | 命令输出 |
| A-03 | 应用构建 | `npm run build` 通过 | out/ |
| A-04 | 单元测试 | `npm test` 全部通过 | tests/ |
| A-05 | macOS 打包 | `npm run dist` 生成 arm64 `.app` | dist/mac-arm64/Sentry.app |
| A-06 | 权限声明 | Info.plist 包含摄像头用途说明 | electron-builder 配置和产物 |
| A-07 | 可重复脚本 | package.json 的 dev/build/test/dist 均可执行 | package.json |

## B. 摄像头与后台运行

| 编号 | 验收项 | 通过条件 | 证据 |
|---|---|---|---|
| B-01 | 摄像头连接 | 应用打开后显示实时摄像头画面 | 动态验收截图 |
| B-02 | 权限失败 | 没有摄像头权限时显示可理解的错误状态 | UI 状态文案 |
| B-03 | 关闭窗口 | 点击关闭后窗口隐藏，进程和菜单栏继续存在 | 主进程/菜单栏动态验收 |
| B-04 | 菜单栏 | 菜单栏可切换布防、打开窗口和退出应用 | Electron 主进程实现 |
| B-05 | 登录启动 | 打包应用设置登录启动，启动参数支持后台隐藏 | `setLoginItemSettings` |
| B-06 | 单摄像头 | 首版稳定使用一个摄像头 | 动态摄像头预览 |

## C. 哨兵触发规则

| 编号 | 验收项 | 通过条件 | 证据 |
|---|---|---|---|
| C-01 | 画面变化检测 | 画面变化产生变化分数并进入分析流程 | MotionDetector |
| C-02 | 主人单独出现 | 全部人脸高置信度匹配主人时不创建事件 | FaceEngine / Monitor |
| C-03 | 陌生人 | 人脸无法匹配主人时创建事件 | Monitor classification |
| C-04 | 混合人物 | 主人和陌生人同时出现时创建 mixed-people 事件 | Monitor classification |
| C-05 | 无人画面变化 | 有变化但无脸时创建 motion-without-person 事件 | Monitor classification |
| C-06 | 未知状态 | 人脸识别异常时按未知人员处理 | Monitor catch path |
| C-07 | 事件去重 | 同一活动期间延长事件而不是每次创建新事件 | activeEvent timer |

## D. 录制与事件数据

| 编号 | 验收项 | 通过条件 | 证据 |
|---|---|---|---|
| D-01 | 循环缓存 | 后台录像会话最多持续约 30 秒；事件发生时保留当前会话作为前置画面 | `RECORDER_SESSION_MS = 30_000` |
| D-02 | 事件后录制 | 事件开始后继续录制 60 秒，并在结束时保存完整 MediaRecorder Blob | `EVENT_EXTENSION_MS` + `stopRecorder` |
| D-03 | 视频保存 | 事件写入本地 WebM 文件 | EventStore |
| D-04 | 截图保存 | 事件保存封面截图 | captureThumbnail |
| D-05 | 元数据 | 保存时间、事件分类、置信度和文件名 | events.json |
| D-06 | 事件列表 | 重启或刷新后事件仍可查看 | 动态保存/刷新验收 |
| D-07 | 回放 | 点击事件后可读取并完整播放视频，播放器无解码错误 | 动态读取验收 + MediaRecorder Blob 回归验收 |
| D-08 | 删除 | 删除事件后视频、元数据和界面条目都消失 | 动态删除验收 |
| D-09 | 自动清理 | 启动时删除超过 7 天的事件文件和元数据 | removeExpired |

## E. 主人人脸与隐私

| 编号 | 验收项 | 通过条件 | 证据 |
|---|---|---|---|
| E-01 | 主人录入 | 清晰人脸可录入并提示成功 | 动态录入验收 |
| E-02 | 特征持久化 | 重启后主人特征仍可使用 | safeStorage + owner-face.bin |
| E-03 | 删除主人 | 删除后本地主人特征文件和 UI 状态清除 | 动态/API 验收 |
| E-04 | 本地处理 | 人脸模型和识别均在本地完成 | public/models + renderer |
| E-05 | 本地存储 | 视频和特征写入 userData，不上传云端 | EventStore |
| E-06 | 默认无录音 | getUserMedia 只申请 video，不申请 audio | monitor.ts |
| E-07 | 安全 bridge | renderer 无 Node 集成，通过 preload IPC 访问主进程 | BrowserWindow 配置 |

## F. 可用性与分发

| 编号 | 验收项 | 通过条件 | 证据 |
|---|---|---|---|
| F-01 | 中文状态 | 运行状态、主人识别和事件状态有中文反馈 | 动态截图 |
| F-02 | 空状态 | 无事件时显示清晰的空状态 | UI |
| F-03 | 错误可见 | 摄像头、识别和录制失败不会静默 | UI callbacks |
| F-04 | 进程退出 | 菜单栏退出能结束应用 | main process |
| F-05 | 签名条件 | 本地 arm64 包成功生成；正式分发前需要有效 Developer ID | 构建输出 |

## 验收结论规则

- 自动化、静态检查和本机动态检查全部通过后，项目进入“首版验收通过”。
- 需要真实陌生人、不同光线、遮挡、系统登录重启或有效 Apple 证书的项目，必须记录实机验收步骤和外部条件。
- 任何阻断启动、摄像头采集、preload bridge、人脸模型加载、事件保存或回放的问题都必须修复后才能通过。
