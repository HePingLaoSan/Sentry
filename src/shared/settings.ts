export interface SentrySettings {
  notificationsEnabled: boolean;
  notificationSoundEnabled: boolean;
  launchAtLogin: boolean;
  postTriggerSeconds: number;
  retentionDays: number;
}

export const DEFAULT_SETTINGS: SentrySettings = {
  notificationsEnabled: true,
  notificationSoundEnabled: false,
  launchAtLogin: true,
  postTriggerSeconds: 60,
  retentionDays: 7
};

export function validateSettings(value: unknown): SentrySettings {
  if (!value || typeof value !== 'object') throw new Error('设置格式无效');
  const input = value as Record<string, unknown>;
  for (const name of ['notificationsEnabled', 'notificationSoundEnabled', 'launchAtLogin']) {
    if (typeof input[name] !== 'boolean') throw new Error('通知或登录启动设置无效');
  }
  if (!Number.isInteger(input.postTriggerSeconds) || Number(input.postTriggerSeconds) < 30 || Number(input.postTriggerSeconds) > 600) {
    throw new Error('录制时长必须为 30～600 秒的整数');
  }
  if (!Number.isInteger(input.retentionDays) || Number(input.retentionDays) < 1 || Number(input.retentionDays) > 365) {
    throw new Error('保存期限必须为 1～365 天的整数');
  }
  return {
    notificationsEnabled: input.notificationsEnabled as boolean,
    notificationSoundEnabled: input.notificationSoundEnabled as boolean,
    launchAtLogin: input.launchAtLogin as boolean,
    postTriggerSeconds: input.postTriggerSeconds as number,
    retentionDays: input.retentionDays as number
  };
}
