import Foundation

@MainActor
final class EventStore: ObservableObject {
    @Published private(set) var events: [SentryEvent] = []

    private let fileManager = FileManager.default
    private let storageDirectory: URL
    private let metadataURL: URL
    var retentionDays = 7

    init() {
        let appSupport = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        storageDirectory = appSupport.appendingPathComponent("Sentry/Events", isDirectory: true)
        metadataURL = storageDirectory.appendingPathComponent("events.json")
        try? fileManager.createDirectory(at: storageDirectory, withIntermediateDirectories: true)
        load()
        removeExpiredEvents()
    }

    func add(_ event: SentryEvent) {
        events.insert(event, at: 0)
        save()
    }

    func delete(_ event: SentryEvent) {
        if let videoURL = event.videoURL { try? fileManager.removeItem(at: videoURL) }
        if let snapshotURL = event.snapshotURL { try? fileManager.removeItem(at: snapshotURL) }
        events.removeAll { $0.id == event.id }
        save()
    }

    func deleteAll() {
        for event in events {
            if let videoURL = event.videoURL { try? fileManager.removeItem(at: videoURL) }
            if let snapshotURL = event.snapshotURL { try? fileManager.removeItem(at: snapshotURL) }
        }
        events.removeAll()
        save()
    }

    func makeEventVideoURL(for id: UUID) -> URL {
        storageDirectory.appendingPathComponent("\(id.uuidString).mov")
    }


    private func removeExpiredEvents() {
        let cutoff = Date().addingTimeInterval(-Double(retentionDays) * 24 * 60 * 60)
        let expired = events.filter { $0.createdAt < cutoff }
        guard !expired.isEmpty else { return }
        expired.forEach { event in
            if let videoURL = event.videoURL { try? fileManager.removeItem(at: videoURL) }
            if let snapshotURL = event.snapshotURL { try? fileManager.removeItem(at: snapshotURL) }
        }
        events.removeAll { $0.createdAt < cutoff }
        save()
    }

    private func load() {
        guard let data = try? Data(contentsOf: metadataURL),
              let decoded = try? JSONDecoder().decode([SentryEvent].self, from: data) else { return }
        events = decoded
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(events) else { return }
        try? data.write(to: metadataURL, options: .atomic)
    }
}
