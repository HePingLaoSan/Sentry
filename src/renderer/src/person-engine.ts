import type { PersonBox } from '../../shared/person-detection';
import { decodePeople } from '../../shared/person-detection';
import { localTF } from './tf-runtime';
import type { LocalGraphModel, LocalTensor } from './tf-runtime';

export class PersonEngine {
  private model: LocalGraphModel | null = null;
  private loading: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private canvas: HTMLCanvasElement | null = null;

  load(): Promise<void> {
    if (this.model) return Promise.resolve();
    if (this.loading) return this.loading;
    const task = this.loadModel();
    this.loading = task;
    void task.then(() => { this.loading = null; }, () => { this.loading = null; });
    return task;
  }

  private async loadModel(): Promise<void> {
    const model = await localTF.loadGraphModel('sentry-model://renderer/models/person/model.json');
    const input = localTF.zeros([1, 300, 300, 3], 'int32');
    let output: LocalTensor[] = [];
    try {
      output = await model.executeAsync(input);
      await Promise.all(output.map(tensor => tensor.data()));
      this.model = model;
    } catch (error) {
      model.dispose();
      throw error;
    } finally {
      input.dispose();
      output.forEach(tensor => tensor.dispose());
    }
  }

  detect(frame: HTMLVideoElement | HTMLCanvasElement): Promise<PersonBox[]> {
    const task = this.queue.then(() => this.infer(frame));
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async infer(frame: HTMLVideoElement | HTMLCanvasElement): Promise<PersonBox[]> {
    if (!this.model) throw new Error('本地人物检测尚未就绪');
    const width = 'videoWidth' in frame ? frame.videoWidth : frame.width;
    const height = 'videoHeight' in frame ? frame.videoHeight : frame.height;
    if (!width || !height) throw new Error('无法读取人物检测画面');
    const scale = Math.min(1, 640 / Math.max(width, height));
    const canvas = this.canvas ?? document.createElement('canvas');
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    if (canvas.width !== targetWidth) canvas.width = targetWidth;
    if (canvas.height !== targetHeight) canvas.height = targetHeight;
    this.canvas = canvas;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('无法创建人物检测画布');
    context.drawImage(frame, 0, 0, canvas.width, canvas.height);
    const input = localTF.tidy(() => localTF.expandDims(localTF.browser.fromPixels(canvas)));
    let output: LocalTensor[] = [];
    try {
      output = await this.model.executeAsync(input);
      const scores = output.find(tensor => tensor.shape.length === 3 && tensor.shape[0] === 1 && tensor.shape[2] === 90);
      const boxes = output.find(tensor => tensor.shape.length === 4 && tensor.shape[0] === 1 && tensor.shape[2] === 1 && tensor.shape[3] === 4);
      if (!scores || !boxes || scores.shape[1] !== boxes.shape[1]) throw new Error('本地人物检测模型输出不匹配');
      return decodePeople(await scores.data(), await boxes.data(), scores.shape[2]);
    } finally {
      input.dispose();
      output.forEach(tensor => tensor.dispose());
    }
  }
}
