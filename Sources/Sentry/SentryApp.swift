import SwiftUI

@main
struct SentryApp: App {
    @StateObject private var appState = AppState()

    var body: some Scene {
        WindowGroup("Sentry") {
            ContentView(appState: appState)
        }
        .windowResizability(.contentSize)

        MenuBarExtra("Sentry", systemImage: menuBarIcon) {
            Text(appState.mode.displayName)
            Divider()
            Button(appState.mode == .disarmed ? "开启哨兵" : "关闭哨兵") {
                appState.toggleArmed()
            }
            Button("打开主窗口") {
                NSApp.activate(ignoringOtherApps: true)
            }
            Divider()
            Button("退出") { NSApp.terminate(nil) }
        }
        .menuBarExtraStyle(.menu)
    }

    private var menuBarIcon: String {
        switch appState.mode {
        case .disarmed: return "shield.slash"
        case .armed: return "shield"
        case .recording: return "record.circle"
        }
    }
}
