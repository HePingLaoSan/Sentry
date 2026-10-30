import * as faceapi from '@vladmandic/face-api';
import type { RecognitionResult } from '../../shared/types';

export class FaceEngine {
  private ownerDescriptor: Float32Array | null = null;
  private loaded = false;

  async load(): Promise<void> {
    if (this.loaded) return;
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri('sentry-model://renderer/models'),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri('sentry-model://renderer/models'),
      faceapi.nets.faceRecognitionNet.loadFromUri('sentry-model://renderer/models')
    ]);
    const descriptor = await window.sentry.getOwnerDescriptor();
    this.ownerDescriptor = descriptor ? new Float32Array(descriptor) : null;
    this.loaded = true;
  }

  async enroll(video: HTMLVideoElement): Promise<Float32Array | null> {
    const detection = await this.detect(video);
    if (!detection.length) return null;
    const largest = detection.sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
    this.ownerDescriptor = largest.descriptor;
    await window.sentry.saveOwnerDescriptor(Array.from(largest.descriptor));
    return largest.descriptor;
  }

  async analyze(video: HTMLVideoElement): Promise<RecognitionResult> {
    const detections = await this.detect(video);
    let ownerFaceCount = 0;
    let unknownFaceCount = 0;
    let bestDistance: number | undefined;

    for (const detection of detections) {
      if (!this.ownerDescriptor) {
        unknownFaceCount += 1;
        continue;
      }
      const distance = faceapi.euclideanDistance(detection.descriptor, this.ownerDescriptor);
      bestDistance = Math.min(bestDistance ?? distance, distance);
      if (distance <= 0.55) ownerFaceCount += 1;
      else unknownFaceCount += 1;
    }

    return {
      faceCount: detections.length,
      ownerFaceCount,
      unknownFaceCount,
      bestDistance
    };
  }

  async clearOwner(): Promise<void> {
    this.ownerDescriptor = null;
    await window.sentry.clearOwnerDescriptor();
  }

  hasOwner(): boolean {
    return this.ownerDescriptor !== null;
  }

  private detect(video: HTMLVideoElement) {
    return faceapi.detectAllFaces(
      video,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.55 })
    ).withFaceLandmarks(true).withFaceDescriptors();
  }
}
