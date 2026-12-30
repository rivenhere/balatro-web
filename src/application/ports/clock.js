/** Port: time source, for testability and auditable timestamps. */
export class Clock {
  /** Return UTC ISO-8601 time (second precision, e.g. 2026-12-30T10:00:00Z). */
  nowIso() {
    throw new Error('Clock.nowIso is not implemented');
  }
}
