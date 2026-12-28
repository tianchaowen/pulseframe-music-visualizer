import type { PulseFrameState } from '../types';

export function installReadOnlyStateExposure(getState: () => PulseFrameState): void {
  const existing = Object.getOwnPropertyDescriptor(window, '__PULSEFRAME_STATE__');
  if (existing && !existing.configurable) {
    return;
  }

  Object.defineProperty(window, '__PULSEFRAME_STATE__', {
    enumerable: true,
    configurable: false,
    get(): Readonly<PulseFrameState> {
      return Object.freeze({ ...getState() });
    }
  });
}
