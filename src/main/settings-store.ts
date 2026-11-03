import { promises as fs } from 'node:fs';
import path from 'node:path';
import { DEFAULT_SETTINGS, validateSettings } from '../shared/settings.ts';
import type { SentrySettings } from '../shared/settings.ts';

export class SettingsStore {
  private value = { ...DEFAULT_SETTINGS };
  private readonly file: string;
  private queue: Promise<unknown> = Promise.resolve();
  warning: string | null = null;
  private retentionVerified = true;

  constructor(root: string) { this.file = path.join(root, 'settings.json'); }

  async initialize(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    try {
      this.value = validateSettings(JSON.parse(await fs.readFile(this.file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      this.retentionVerified = false;
      this.warning = '无法读取已保存的设置，当前使用默认值；原设置文件已保留。过期清理已暂停，请确认保存期限并保存设置后恢复。';
    }
  }

  get(): SentrySettings { return { ...this.value }; }

  retentionDaysForCleanup(): number | null {
    return this.retentionVerified ? this.value.retentionDays : null;
  }

  save(value: unknown): Promise<SentrySettings> {
    let next: SentrySettings;
    try { next = validateSettings(value); }
    catch (error) { return Promise.reject(error); }
    const operation = this.queue.then(async () => {
      await fs.writeFile(`${this.file}.tmp`, JSON.stringify(next, null, 2), 'utf8');
      await fs.rename(`${this.file}.tmp`, this.file);
      this.value = next;
      this.retentionVerified = true;
      this.warning = null;
      return this.get();
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }
}
