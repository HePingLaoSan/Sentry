import Foundation
import ServiceManagement

@available(macOS 13.0, *)
final class LoginItemService {
    var status: SMAppService.Status { SMAppService.mainApp.status }

    func registerIfPackagedApp() {
        guard Bundle.main.bundleURL.pathExtension == "app" else { return }
        guard status != .enabled else { return }
        try? SMAppService.mainApp.register()
    }

    func unregister() {
        try? SMAppService.mainApp.unregister()
    }
}
