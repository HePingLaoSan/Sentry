import * as faceapi from '@vladmandic/face-api';
import type { RecognitionResult } from '../../shared/types';
import { countUnverifiedPeople } from '../../shared/person-detection';
import type { FaceBox } from '../../shared/person-detection';
import { PersonEngine } from './person-engine';
import { initializeInference } from './tf-runtime';

export class FaceEngine {
  private ownerDescriptor: Float32Array | null = null;
  private loaded = false;
  private readonly personEngine = new PersonEngine();

  async load(): Promise<void> {
    if (this.loaded) return;
    await initializeInference();
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri('sentry-model://renderer/models'),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri('sentry-model://renderer/models'),
      faceapi.nets.faceRecognitionNet.loadFromUri('sentry-model://renderer/models'),
      this.personEngine.load()
    ]);
    const descriptor = await window.sentry.getOwnerDescriptor();
    this.ownerDescriptor = descriptor ? new Float32Array(descriptor) : null;
    this.loaded = true;
  }

  async enroll(video: HTMLVideoElement): Promise<Float32Array | null> {
    const frame = document.createElement('canvas');
    frame.width = video.videoWidth;
    frame.height = video.videoHeight;
    frame.getContext('2d')?.drawImage(video, 0, 0);
    try {
      const detection = await this.detect(frame);
      if (!detection.length) return null;
      if (detection.length !== 1) throw new Error('请确保画面中只有你一人，再录入主人脸');
      const people = await this.personEngine.detect(frame);
      const box = detection[0].detection.box;
      const face = { x: box.x / frame.width, y: box.y / frame.height, width: box.width / frame.width, height: box.height / frame.height, owner: true };
      if (people.length !== 1 || countUnverifiedPeople(people, [face]) !== 0) throw new Error('无法确认画面中只有你一人，请正面入镜后重试');
      const descriptor = detection[0].descriptor;
      await window.sentry.saveOwnerDescriptor(Array.from(descriptor));
      this.ownerDescriptor = descriptor;
      return descriptor;
    } finally { frame.width = 0; frame.height = 0; }
  }

  async analyze(video: HTMLVideoElement | HTMLCanvasElement): Promise<RecognitionResult> {
    const detections = await this.detect(video);
    const people = await this.personEngine.detect(video);
    const width = 'videoWidth' in video ? video.videoWidth : video.width;
    const height = 'videoHeight' in video ? video.videoHeight : video.height;
    const faceBoxes: FaceBox[] = [];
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
      const owner = distance <= 0.55;
      if (owner) ownerFaceCount += 1;
      else unknownFaceCount += 1;
      const box = detection.detection.box;
      faceBoxes.push({ x: box.x / width, y: box.y / height, width: box.width / width, height: box.height / height, owner });
    }

    return {
      personCount: people.length,
      unverifiedPersonCount: countUnverifiedPeople(people, faceBoxes),
      faceCount: detections.length,
      ownerFaceCount,
      unknownFaceCount,
      bestDistance
    };
  }

  async clearOwner(): Promise<void> {
    await window.sentry.clearOwnerDescriptor();
    this.ownerDescriptor = null;
  }

  hasOwner(): boolean {
    return this.ownerDescriptor !== null;
  }

  private detect(video: HTMLVideoElement | HTMLCanvasElement) {
    return faceapi.detectAllFaces(
      video,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.55 })
    ).withFaceLandmarks(true).withFaceDescriptors();
  }
}
