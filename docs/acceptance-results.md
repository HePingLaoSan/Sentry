# Sentry 首版验收记录

验收日期：2026-10-30（Asia/Shanghai）
验收版本：Electron macOS arm64 原型

## 已通过

- `npx tsc --noEmit` 通过。
- `npm run build` 通过。
- `npm test` 通过，共 4 项：主人单独出现不触发、陌生人/混合人员/无人画面变化分类、事件分类约束。
- `npm run dist` 成功生成 `dist/mac-arm64/Sentry.app`。
- 打包应用成功启动并创建 renderer target。
- `window.sentry` preload bridge 可用。
- 摄像头权限和实时视频预览通过；动态验收截图中可见摄像头画面和 macOS 摄像头隐私指示灯。
- 人脸模型资源通过 `sentry-model://` 自定义协议加载，模型请求返回 HTTP 200，解决了 file URL 下 `Failed to fetch` 的启动阻断。
- 主人人脸录入成功，界面显示“主人脸录入成功”。
- 主人人脸特征保存后刷新应用仍可恢复；读取到 128 维特征。
- 布防后保持主人单独出现在摄像头画面，事件数量保持为 0。
- 通过事件 IPC 验证事件写入、刷新后列表恢复、视频读取、回放面板显示、删除后事件数量归零。
- 通过 macOS Electron 实际 MediaRecorder 录制 4 秒视频并回放验证：时长约 4 秒、播放器无解码错误；连续生成的两条事件读取到不同 Blob。
- 登录启动设置成功触发 macOS“登录项已添加”通知。
- 摄像头调用只申请 video，默认不申请 audio。
- 主进程使用 contextIsolation 和 nodeIntegration=false，renderer 通过 preload bridge 访问本地能力。

## 验收中使用的修复

- 修复打包后 preload 路径扩展名错误：`index.js` 改为 `index.mjs`。
- 修复 electron-vite 注入 `__dirname` 后重复声明导致的启动 SyntaxError。
- 为 file URL 页面增加安全的人脸模型自定义协议，保持 preload bridge 可用。
- 将核心识别决策抽成纯函数，并增加单元测试。
- 修复 MediaRecorder 分片直接拼接导致的 WebM 时间戳和解码错误；改为约 30 秒一个完整录像会话，事件结束时保存完整 Blob。

## 外部条件

- 当前本机没有有效的 Developer ID Application 证书，electron-builder 输出未做正式 Apple 代码签名；本地 arm64 运行验收已通过。对外分发、公证和 Gatekeeper 验收需要有效 Apple Developer ID 证书。
- 真实陌生人、主人与陌生人同时入镜、遮挡/夜间/低光环境需要第二个人和具体摄像头场景；代码决策路径和自动化分类测试已通过，现场验收需在有相应参与者和环境时执行。

## 当前结论

本地可验证的首版功能验收通过。剩余两项属于外部现场条件：Apple 正式签名/公证，以及需要第二个人配合的真实陌生人画面验收。
