import AVFoundation
import Combine
import Foundation

@MainActor
final class AppState: ObservableObject {
    let cameraService = CameraService()
    let faceRecognition = FaceRecognitionService()
    let eventStore = EventStore()
    private let loginItemService = LoginItemService()

    @Published var mode: SentryMode = .disarmed
    @Published var lastMotionScore: Double = 0
    @Published var lastStatusMessage = "等待开启摄像头"
    @Published var isEnrollingOwner = false
    @Published var lastRecognition: RecognitionResult?
    @Published var notificationEnabled = true

    private let motionDetector = MotionDetector()
    private var recordingEvent: SentryEvent?
    private var recordingStopTask: Task<Void, Never>?
    private var lastAnalysisDate = Date.distantPast

    init() {
        loginItemService.registerIfPackagedApp()
        cameraService.onSampleBuffer = { [weak self] sampleBuffer in
            self?.process(sampleBuffer: sampleBuffer)
        }
        cameraService.onError = { [weak self] error in
            Task { @MainActor in
                self?.lastStatusMessage = "录制失败：\(error.localizedDescription)"
            }
        }
    }

    func startCamera() {
        cameraService.requestAccessAndStart()
        lastStatusMessage = "正在请求摄像头权限"
    }

    func toggleArmed() {
        mode = mode == .disarmed ? .armed : .disarmed
        motionDetector.reset()
        lastStatusMessage = mode == .armed ? "哨兵已布防" : "哨兵已撤防"
        if mode == .disarmed { stopRecording() }
    }

    func beginOwnerEnrollment() {
        isEnrollingOwner = true
        lastStatusMessage = "请正对摄像头，保持人脸清晰"
    }

    func clearOwner() {
        faceRecognition.clearOwner()
        lastStatusMessage = "已删除主人脸数据"
    }

    private func process(sampleBuffer: CMSampleBuffer) {
        let motionScore = motionDetector.score(for: sampleBuffer)
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.lastMotionScore = motionScore
        }

        guard motionScore >= motionDetector.threshold else { return }
        let now = Date()
        guard now.timeIntervalSince(lastAnalysisDate) >= 0.8 else { return }
        lastAnalysisDate = now

        if isEnrollingOwner {
            Task { @MainActor [weak self] in
                guard let self else { return }
                do {
                    if try self.faceRecognition.enrollOwner(from: sampleBuffer) {
                        self.isEnrollingOwner = false
                        self.lastStatusMessage = "主人脸数据录入成功"
                    } else {
                        self.lastStatusMessage = "没有检测到清晰人脸，请调整位置"
                    }
                } catch {
                    self.lastStatusMessage = "人脸录入失败：\(error.localizedDescription)"
                }
            }
            return
        }

        guard mode == .armed || mode == .recording else { return }
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let result = try self.faceRecognition.recognize(from: sampleBuffer)
                self.lastRecognition = result
                if result.isOwnerOnly {
                    self.lastStatusMessage = "检测到主人，忽略本次变化"
                } else if result.containsUnknownPerson || result.faceCount == 0 {
                    self.startEvent(classification: result.faceCount == 0 ? .motionWithoutPerson : .unknownPerson)
                }
            } catch {
                self.lastStatusMessage = "人脸分析失败，已按未知事件处理"
                self.startEvent(classification: .unknownPerson)
            }
        }
    }

    private func startEvent(classification: SentryEvent.Classification) {
        if recordingEvent != nil {
            scheduleRecordingStop()
            return
        }

        let eventID = UUID()
        let event = SentryEvent(
            id: eventID,
            createdAt: Date(),
            classification: classification,
            videoURL: eventStore.makeEventVideoURL(for: eventID),
            snapshotURL: nil,
            confidence: lastRecognition?.bestOwnerDistance.map(Double.init),
            note: nil
        )
        recordingEvent = event
        mode = .recording
        lastStatusMessage = "检测到事件，正在录制"
        if let videoURL = event.videoURL {
            cameraService.startRecording(to: videoURL, delegate: cameraService)
        }
        scheduleRecordingStop()
    }

    private func scheduleRecordingStop() {
        recordingStopTask?.cancel()
        recordingStopTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(60))
            guard !Task.isCancelled else { return }
            self?.stopRecording()
        }
    }

    private func stopRecording() {
        recordingStopTask?.cancel()
        cameraService.stopRecording()
        if let recordingEvent {
            eventStore.add(recordingEvent)
        }
        recordingEvent = nil
        if mode == .recording { mode = .armed }
        lastStatusMessage = "事件已保存"
    }
}
