import { spawn } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';

export interface EventVideoProcessor {
  toMP4(input: string, output: string, trimStartSeconds?: number): Promise<void>;
}

/** Bundled executable: no external programs or network calls are needed at runtime. */
export class VideoProcessor implements EventVideoProcessor {
  async toMP4(input: string, output: string, trimStartSeconds = 0): Promise<void> {
    if (!ffmpeg) throw new Error('当前平台缺少本地视频处理程序');
    if (!Number.isFinite(trimStartSeconds) || trimStartSeconds < 0) throw new Error('录像裁剪时间无效');
    const executable = ffmpeg.replace(/app\.asar([/\\])/, 'app.asar.unpacked$1');
    const args = ['-hide_banner', '-loglevel', 'error', '-y'];
    if (trimStartSeconds > 0) args.push('-ss', String(trimStartSeconds));
    args.push('-i', input, '-map', '0:v:0', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-f', 'mp4', output);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      let detail = '';
      child.stderr.on('data', (chunk: Buffer) => { detail = (detail + chunk.toString()).slice(-2000); });
      child.once('error', (error) => reject(new Error(`无法启动本地视频处理程序：${error.message}`)));
      child.once('close', (code) => code === 0 ? resolve() : reject(new Error(`MP4 视频处理失败：${detail.trim() || `退出状态 ${code}`}`)));
    });
  }
}
