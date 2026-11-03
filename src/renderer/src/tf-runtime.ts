import * as faceapi from '@vladmandic/face-api';

export interface LocalTensor {
  shape: number[];
  data(): Promise<ArrayLike<number>>;
  dispose(): void;
}
export interface LocalGraphModel {
  executeAsync(input: LocalTensor): Promise<LocalTensor[]>;
  dispose(): void;
}

// face-api bundles the complete TFJS runtime, while its declarations expose
// only a subset. Reuse that engine and its local backends for graph execution.
export const localTF = faceapi.tf as unknown as {
  setBackend(name: string): Promise<boolean>;
  ready(): Promise<void>;
  setWasmPaths(prefix: string): void;
  setThreadsCount(count: number): void;
  loadGraphModel(url: string): Promise<LocalGraphModel>;
  tidy<T>(operation: () => T): T;
  zeros(shape: number[], type: 'int32'): LocalTensor;
  expandDims(tensor: LocalTensor): LocalTensor;
  browser: { fromPixels(input: HTMLCanvasElement): LocalTensor };
};

let initialization: Promise<void> | null = null;

export function initializeInference(): Promise<void> {
  if (initialization) return initialization;
  const task = (async () => {
    localTF.setWasmPaths('sentry-model://renderer/models/wasm/');
    localTF.setThreadsCount(1);
    try {
      if (await localTF.setBackend('wasm')) { await localTF.ready(); return; }
    } catch { /* The local CPU backend remains available if WASM cannot start. */ }
    if (!await localTF.setBackend('cpu')) throw new Error('本地识别引擎无法启动');
    await localTF.ready();
  })();
  initialization = task;
  void task.catch(() => { if (initialization === task) initialization = null; });
  return task;
}
