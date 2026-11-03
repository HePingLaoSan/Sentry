export function describeStartError(error: unknown): string {
  const name = error && typeof error === 'object' && 'name' in error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return '摄像头未获授权，请在“系统设置 → 隐私与安全性 → 摄像头”允许 Sentry 后重新打开应用。';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '没有找到摄像头，请接入摄像头后重新打开应用。';
  if (name === 'NotReadableError' || name === 'TrackStartError') return '摄像头暂时不可用，请检查连接或是否被其他应用占用。';
  return `摄像头或识别模型启动失败：${error instanceof Error ? error.message : '请重新打开应用重试'}`;
}

export function describeSaveError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/\bENOSPC\b|disk full/i.test(message)) return '本机可用空间不足，请释放空间后重试';
  if (/\b(EACCES|EPERM|EROFS)\b|permission denied/i.test(message)) return '本地数据目录无法写入，请检查目录权限后重试';
  if (/\b(EISDIR|ENOTDIR|ENOENT)\b/.test(message)) return '本地存储路径异常，请检查数据目录后重试';
  const detail = message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
  return /[\u3400-\u9fff]/u.test(detail) ? detail : '本地录像写入失败，请检查可用空间和目录权限后重试';
}
