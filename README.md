# Sentry

Sentry 是一个运行在 macOS 上的本地哨兵模式应用：连接 PC 接入的摄像头，检测画面变化，识别主人并保存陌生人事件。

## 技术栈

- Electron
- TypeScript
- React
- Vite / electron-vite
- Chromium `getUserMedia` + `MediaRecorder`
- `@vladmandic/face-api` 本地人脸检测和特征比对
- 本地 COCO-SSD MobileNet v2 人物检测，结合人脸与身体匹配判断是否可以忽略主人；优先使用随包 WASM，失败回退 CPU
- Electron 主进程负责菜单栏、后台运行、本地事件存储和通知
- Electron `safeStorage` 加密主人脸特征数据

## 开发

使用 Node.js 22.18 或更新版本，按锁文件安装依赖：

```bash
npm ci
npm run dev
```

## 构建 macOS 应用

```bash
npm run dist
```

构建产物位于 `dist/`。`npm run dist` 生成本机调试包：使用 ad-hoc 签名封装完整资源，本机调试包不启用 hardened runtime，避免沿用 Electron 原始、与当前资源不匹配的签名。它不代表 Developer ID 签名、公证或 Gatekeeper 已通过。正式分发应使用有效 Developer ID 重新打包、启用 hardened runtime 并完成公证与目标 Mac 验收。

应用默认在用户登录后启动，仅在 macOS 顶部菜单栏显示图标，不在 Dock 中显示。点击菜单栏图标可开启/关闭哨兵、打开主窗口和退出；关闭窗口后继续后台运行。


## 验收状态

首版范围、实际通过记录和未完成项分别维护在 [验收标准](docs/acceptance.md)、[验收记录](docs/acceptance-results.md) 、[逐项验收审计](docs/acceptance-audit.md) 与 [需求逐项对照](docs/requirements-traceability.md)，待现场执行的步骤见 [现场验收](docs/manual-acceptance.md)。事件管理、关键时刻、缩略图、MP4 导出与设置已实现并完成自动化及隔离录制检查；真人复杂场景、实际登录启动和正式签名分发仍待验。
