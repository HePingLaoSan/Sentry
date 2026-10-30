import CoreImage
import Foundation
import Vision

final class FaceRecognitionService {
    private(set) var ownerTemplate: VNFeaturePrintObservation?
    var ownerMatchThreshold: Float = 0.55

    private let ownerTemplateURL: URL

    init() {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let directory = appSupport.appendingPathComponent("Sentry", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        ownerTemplateURL = directory.appendingPathComponent("owner-face.dat")
        loadOwnerTemplate()
    }

    var hasOwner: Bool { ownerTemplate != nil }

    func clearOwner() {
        ownerTemplate = nil
        try? FileManager.default.removeItem(at: ownerTemplateURL)
    }

    @discardableResult
    func enrollOwner(from sampleBuffer: CMSampleBuffer) throws -> Bool {
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            return false
        }
        let faces = try detectFaces(in: pixelBuffer)
        guard let face = faces.max(by: { $0.boundingBox.width * $0.boundingBox.height < $1.boundingBox.width * $1.boundingBox.height }),
              let featurePrint = try makeFaceFeaturePrint(from: pixelBuffer, face: face) else {
            return false
        }
        ownerTemplate = featurePrint
        saveOwnerTemplate()
        return true
    }

    func recognize(from sampleBuffer: CMSampleBuffer) throws -> RecognitionResult {
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            return RecognitionResult(faceCount: 0, ownerFaceCount: 0, unknownFaceCount: 0, bestOwnerDistance: nil)
        }

        let faceObservations = try detectFaces(in: pixelBuffer)
        guard !faceObservations.isEmpty else {
            return RecognitionResult(faceCount: 0, ownerFaceCount: 0, unknownFaceCount: 0, bestOwnerDistance: nil)
        }

        var ownerCount = 0
        var unknownCount = 0
        var bestDistance: Float?

        for face in faceObservations {
            guard let featurePrint = try makeFaceFeaturePrint(from: pixelBuffer, face: face),
                  let ownerTemplate else {
                unknownCount += 1
                continue
            }

            var distance: Float = 0
            try featurePrint.computeDistance(&distance, to: ownerTemplate)
            bestDistance = min(bestDistance ?? distance, distance)
            if distance <= ownerMatchThreshold {
                ownerCount += 1
            } else {
                unknownCount += 1
            }
        }

        return RecognitionResult(
            faceCount: faceObservations.count,
            ownerFaceCount: ownerCount,
            unknownFaceCount: unknownCount,
            bestOwnerDistance: bestDistance
        )
    }


    private func saveOwnerTemplate() {
        guard let ownerTemplate,
              let data = try? NSKeyedArchiver.archivedData(withRootObject: ownerTemplate, requiringSecureCoding: false) else {
            return
        }
        try? data.write(to: ownerTemplateURL, options: .atomic)
    }

    private func loadOwnerTemplate() {
        guard let data = try? Data(contentsOf: ownerTemplateURL),
              let template = try? NSKeyedUnarchiver.unarchivedObject(ofClass: VNFeaturePrintObservation.self, from: data) else {
            return
        }
        ownerTemplate = template
    }

    private func detectFaces(in pixelBuffer: CVPixelBuffer) throws -> [VNFaceObservation] {
        let request = VNDetectFaceRectanglesRequest()
        let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up, options: [:])
        try handler.perform([request])
        return request.results ?? []
    }

    private func makeFaceFeaturePrint(
        from pixelBuffer: CVPixelBuffer,
        face: VNFaceObservation? = nil
    ) throws -> VNFeaturePrintObservation? {
        let request = VNGenerateImageFeaturePrintRequest()
        request.revision = VNGenerateImageFeaturePrintRequestRevision1

        if let face {
            let ciImage = CIImage(cvPixelBuffer: pixelBuffer)
            let rect = CGRect(
                x: face.boundingBox.minX * ciImage.extent.width,
                y: face.boundingBox.minY * ciImage.extent.height,
                width: face.boundingBox.width * ciImage.extent.width,
                height: face.boundingBox.height * ciImage.extent.height
            ).insetBy(dx: -20, dy: -20).intersection(ciImage.extent)
            let cropped = ciImage.cropped(to: rect)
            let handler = VNImageRequestHandler(ciImage: cropped, orientation: .up, options: [:])
            try handler.perform([request])
        } else {
            let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up, options: [:])
            try handler.perform([request])
        }

        return request.results?.first
    }
}
