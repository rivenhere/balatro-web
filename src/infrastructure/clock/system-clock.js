import { Clock } from '../../application/ports/clock.js';

/** 端口 Clock 的系统实现：UTC ISO-8601 秒精度。 */
export class SystemClock extends Clock {
  nowIso() {
    return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
}
