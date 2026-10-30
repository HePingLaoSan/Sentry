import SwiftUI

struct ContentView: View {
    @ObservedObject var appState: AppState

    var body: some View {
        NavigationSplitView {
            List {
                Section("哨兵") {
                    Label(appState.mode.displayName, systemImage: modeIcon)
                        .foregroundStyle(modeColor)
                    Button(appState.mode == .disarmed ? "开启哨兵" : "关闭哨兵") {
                        appState.toggleArmed()
                    }
                    .buttonStyle(.borderedProminent)
                }

                Section("主人识别") {
                    Button(appState.isEnrollingOwner ? "正在等待人脸…" : "录入主人脸") {
                        appState.beginOwnerEnrollment()
                    }
                    .disabled(appState.isEnrollingOwner)
                    Button("删除主人脸数据", role: .destructive) {
                        appState.clearOwner()
                    }
                    .disabled(!appState.faceRecognition.hasOwner)
                    Text(appState.faceRecognition.hasOwner ? "已录入主人" : "尚未录入主人")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Section("状态") {
                    LabeledContent("摄像头", value: appState.cameraService.cameraName ?? "未连接")
                    LabeledContent("变化分数", value: String(format: "%.3f", appState.lastMotionScore))
                    Text(appState.lastStatusMessage)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationSplitViewColumnWidth(min: 220, ideal: 260)
        } detail: {
            VStack(spacing: 0) {
                if appState.cameraService.authorizationStatus == .authorized {
                    CameraPreview(session: appState.cameraService.session)
                        .frame(minWidth: 640, minHeight: 400)
                } else {
                    VStack(spacing: 12) {
                        Image(systemName: "camera.fill")
                            .font(.system(size: 42))
                            .foregroundStyle(.secondary)
                        Text("需要摄像头权限")
                            .font(.title3)
                        Text("允许 Sentry 访问摄像头后才能启动哨兵模式。")
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }

                HStack {
                    Circle()
                        .fill(modeColor)
                        .frame(width: 10, height: 10)
                    Text(appState.lastStatusMessage)
                    Spacer()
                    Button("启动摄像头") { appState.startCamera() }
                }
                .padding()
                .background(.bar)
            }
        }
        .frame(minWidth: 920, minHeight: 620)
        .onAppear { appState.startCamera() }
    }

    private var modeIcon: String {
        switch appState.mode {
        case .disarmed: return "shield.slash"
        case .armed: return "shield"
        case .recording: return "record.circle"
        }
    }

    private var modeColor: Color {
        switch appState.mode {
        case .disarmed: return .secondary
        case .armed: return .green
        case .recording: return .red
        }
    }
}
