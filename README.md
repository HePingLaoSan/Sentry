# Sentry

Sentry 是一个运行在 macOS 上的本地哨兵模式应用：连接 PC 接入的摄像头，检测画面变化，识别主人并保存陌生人事件。

## 技术栈

- Electron
- TypeScript
- React
- Vite / electron-vite
- Chromium `getUserMedia` + `MediaRecorder`
- `@vladmandic/face-api` 本地人脸检测和特征比对
- Electron 主进程负责菜单栏、后台运行、本地事件存储和通知
- Electron `safeStorage` 加密主人脸特征数据

## 开发

```bash
npm install
npm run dev
```

## 构建 macOS 应用

```bash
npm run dist
```

构建产物位于 `dist/`。应用默认在用户登录后启动，关闭窗口后继续通过菜单栏运行。
