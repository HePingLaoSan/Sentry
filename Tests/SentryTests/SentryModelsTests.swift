import XCTest
@testable import Sentry

final class SentryModelsTests: XCTestCase {
    func testOwnerOnlyRecognitionSuppressesUnknownPeople() {
        let result = RecognitionResult(faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0, bestOwnerDistance: 0.2)

        XCTAssertTrue(result.isOwnerOnly)
        XCTAssertFalse(result.containsUnknownPerson)
    }

    func testMixedRecognitionTriggersUnknownPersonHandling() {
        let result = RecognitionResult(faceCount: 2, ownerFaceCount: 1, unknownFaceCount: 1, bestOwnerDistance: 0.2)

        XCTAssertFalse(result.isOwnerOnly)
        XCTAssertTrue(result.containsUnknownPerson)
    }

    func testEventClassificationRoundTripsThroughCodable() throws {
        let event = SentryEvent(
            id: UUID(),
            createdAt: Date(timeIntervalSince1970: 1_700_000_000),
            classification: .unknownPerson,
            videoURL: URL(fileURLWithPath: "/tmp/event.mov"),
            snapshotURL: nil,
            confidence: 0.31,
            note: "unknown"
        )

        let data = try JSONEncoder().encode(event)
        let decoded = try JSONDecoder().decode(SentryEvent.self, from: data)

        XCTAssertEqual(decoded, event)
    }
}
