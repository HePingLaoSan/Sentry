import type { SentryBridge } from '../../shared/types';

declare global {
  interface Window {
    sentry: SentryBridge;
  }
}

export {};
