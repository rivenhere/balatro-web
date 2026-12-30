import { Clock } from '../../application/ports/clock.js';

/** System implementation of the Clock port: UTC ISO-8601, second precision. */
export class SystemClock extends Clock {
  nowIso() {
    return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
}
