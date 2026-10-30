export class ChunkBuffer<T> {
  private readonly chunks: T[] = [];

  private readonly maxLength: number;

  constructor(maxLength: number) {
    if (!Number.isInteger(maxLength) || maxLength < 1) throw new Error('maxLength must be a positive integer');
    this.maxLength = maxLength;
  }

  push(chunk: T): void {
    this.chunks.push(chunk);
    while (this.chunks.length > this.maxLength) this.chunks.shift();
  }

  toArray(): T[] {
    return [...this.chunks];
  }

  get length(): number {
    return this.chunks.length;
  }
}
