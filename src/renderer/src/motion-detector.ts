export class MotionDetector {
  threshold = 0.075;
  private canvas: HTMLCanvasElement | null = null;
  private previous: Uint8ClampedArray | null = null;

  reset(): void {
    this.previous = null;
  }

  score(video: HTMLVideoElement): number {
    if (!video.videoWidth || !video.videoHeight) return 0;
    const width = 64;
    const height = 36;
    const canvas = this.canvas ?? document.createElement('canvas');
    if (!this.canvas) {
      canvas.width = width;
      canvas.height = height;
      this.canvas = canvas;
    }
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return 0;
    context.drawImage(video, 0, 0, width, height);
    const current = context.getImageData(0, 0, width, height).data;
    if (!this.previous) {
      this.previous = new Uint8ClampedArray(current);
      return 0;
    }

    let total = 0;
    let changed = 0;
    for (let index = 0; index < current.length; index += 4) {
      const oldLuma = this.previous[index] * 0.299 + this.previous[index + 1] * 0.587 + this.previous[index + 2] * 0.114;
      const newLuma = current[index] * 0.299 + current[index + 1] * 0.587 + current[index + 2] * 0.114;
      const difference = Math.abs(oldLuma - newLuma);
      total += difference;
      if (difference >= 18) changed += 1;
    }
    this.previous = new Uint8ClampedArray(current);
    if (changed < 20) return 0;
    return total / ((current.length / 4) * 255);
  }
}
