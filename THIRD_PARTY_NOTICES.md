# 第三方许可与资源来源

根目录 `LICENSE` 中的 MIT License 适用于 Sentry 自有源码与文档。第三方组件保留各自版权与许可证；下表是直接依赖及随仓库资源的说明，不能替代全部传递依赖和最终发行产物的许可清单。

## JavaScript 与桌面运行时

| 组件 | 本次核查版本 | 上游声明许可证 | 来源/说明 |
|---|---|---|---|
| Electron | 45.1.0 | MIT；Chromium 等内含组件有各自许可 | <https://github.com/electron/electron>；发行时保留 Electron 的 LICENSE 和 LICENSES.chromium.html |
| React / React DOM | 19.3.1 | MIT | <https://github.com/facebook/react>；许可证随 npm 包提供 |
| @vladmandic/face-api | 1.7.15 | MIT | <https://github.com/vladmandic/face-api>；保留的原文见 [face-api-MIT.txt](licenses/face-api-MIT.txt) |
| ffmpeg-static | 5.3.0 | GPL-3.0-or-later | <https://github.com/eugeneware/ffmpeg-static>；包许可证原文见 [ffmpeg-static-GPL.txt](licenses/ffmpeg-static-GPL.txt)；可执行程序需另核查，见下节 |

版本解析以 `package-lock.json` 为准。构建工具及传递依赖的许可原文随各自安装包提供；上述表格不表示这些组件全部采用 MIT。

## 随仓库分发的模型和 WASM

- 人脸检测、关键点和识别的六个模型/manifest 文件，与本机安装的 `@vladmandic/face-api@1.7.15/model/` 逐字节核对一致。来源、文件大小和 SHA-256 见 [face-model-provenance.json](src/renderer/public/models/face-model-provenance.json)，该包上游 MIT 声明保存在 [licenses/face-api-MIT.txt](licenses/face-api-MIT.txt)。本声明记录包中来源及许可，不对训练数据作额外授权承诺。
- COCO-SSD SSD MobileNet v2 人物模型：TensorFlow Models 上游 Apache-2.0。来源说明见 [person/README.md](src/renderer/public/models/person/README.md)，保留原文见 [person/LICENSE](src/renderer/public/models/person/LICENSE)。
- TensorFlow.js WASM backend 4.22.0：Apache-2.0。说明与许可原文见 [wasm/README.md](src/renderer/public/models/wasm/README.md) 和 [wasm/LICENSE](src/renderer/public/models/wasm/LICENSE)。
- 人物模型及 WASM 的固定来源与文件哈希记录在 [inference-integrity.json](src/renderer/public/models/inference-integrity.json)。

## FFmpeg 二进制与应用发布限制

`ffmpeg-static` 是 npm 包，其包许可证与它下载的具体 FFmpeg 可执行程序的构建许可需分别核查。FFmpeg 的许可证由编译选项和所含组件决定，不能仅凭 npm 包名或项目 MIT License 推断可再分发。

2026-11-03 对本机 `node_modules/ffmpeg-static/ffmpeg -L` 的实际检查显示：版本 6.0，配置包含 `--enable-gpl`、`--enable-version3` 与 `--enable-nonfree`；程序明确报告其包含 nonfree 部分并不可再分发。二进制所附的上游许可说明保留在 [ffmpeg-binary-license-notes.txt](licenses/ffmpeg-binary-license-notes.txt)。

因此：

- 本源码仓库不提交 `node_modules/`、FFmpeg 可执行文件、`dist/` 或应用安装包。
- 当前本机调试包不能作为公开安装包直接发布；Apple 签名或公证通过也不改变此限制。
- 发布前必须换用允许再分发的 FFmpeg 构建，逐项检查实际 `-L`/`-buildconf` 输出及第三方组件许可，并准备对应版权声明、许可证和所要求的源码/构建材料。
- 其他机器执行 `npm ci` 获得的二进制应重新核查，不能把本机结果当作所有平台/版本的固定许可结论。

上游许可与分发说明：<https://ffmpeg.org/legal.html>。
