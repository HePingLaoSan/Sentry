import AVFoundation
import CoreVideo

final class MotionDetector {
    var threshold: Double = 0.075
    var minimumChangedSamples: Int = 20

    private var previousSamples: [UInt8]?

    func reset() {
        previousSamples = nil
    }

    func score(for sampleBuffer: CMSampleBuffer) -> Double {
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return 0 }
        let samples = luminanceSamples(from: pixelBuffer)
        guard !samples.isEmpty else { return 0 }

        defer { previousSamples = samples }
        guard let previousSamples, previousSamples.count == samples.count else { return 0 }

        var totalDifference = 0
        var changedCount = 0
        for (old, new) in zip(previousSamples, samples) {
            let difference = abs(Int(old) - Int(new))
            totalDifference += difference
            if difference >= 12 { changedCount += 1 }
        }

        guard changedCount >= minimumChangedSamples else { return 0 }
        return Double(totalDifference) / Double(samples.count * 255)
    }

    func indicatesMotion(for sampleBuffer: CMSampleBuffer) -> Bool {
        score(for: sampleBuffer) >= threshold
    }

    private func luminanceSamples(from pixelBuffer: CVPixelBuffer) -> [UInt8] {
        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }

        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let rowStride = CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 0)
        let format = CVPixelBufferGetPixelFormatType(pixelBuffer)
        guard let baseAddress = CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 0) else { return [] }

        let data = baseAddress.assumingMemoryBound(to: UInt8.self)
        let stepX = max(1, width / 32)
        let stepY = max(1, height / 18)
        var samples: [UInt8] = []
        samples.reserveCapacity(32 * 18)

        for y in stride(from: 0, to: height, by: stepY) {
            for x in stride(from: 0, to: width, by: stepX) {
                switch format {
                case kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
                     kCVPixelFormatType_420YpCbCr8BiPlanarFullRange:
                    samples.append(data[y * rowStride + x])
                default:
                    let pixelStride = max(1, CVPixelBufferGetBytesPerRow(pixelBuffer) / max(width, 1))
                    samples.append(data[y * rowStride + x * pixelStride])
                }
            }
        }
        return samples
    }
}
