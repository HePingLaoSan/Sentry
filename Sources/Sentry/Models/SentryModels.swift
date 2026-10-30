import Foundation

struct SentryEvent: Identifiable, Codable, Hashable {
    enum Classification: String, Codable, CaseIterable {
        case ownerOnly
        case unknownPerson
        case mixedPeople
        case motionWithoutPerson
        case cameraAnomaly
    }

    let id: UUID
    let createdAt: Date
    let classification: Classification
    let videoURL: URL?
    let snapshotURL: URL?
    let confidence: Double?
    let note: String?
}

enum SentryMode: String, CaseIterable, Identifiable {
    case disarmed
    case armed
    case recording

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .disarmed: return "已撤防"
        case .armed: return "已布防"
        case .recording: return "录制中"
        }
    }
}

struct RecognitionResult: Equatable {
    let faceCount: Int
    let ownerFaceCount: Int
    let unknownFaceCount: Int
    let bestOwnerDistance: Float?

    var isOwnerOnly: Bool {
        faceCount > 0 && unknownFaceCount == 0 && ownerFaceCount == faceCount
    }

    var containsUnknownPerson: Bool {
        unknownFaceCount > 0
    }
}
