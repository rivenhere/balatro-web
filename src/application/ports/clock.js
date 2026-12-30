/** 端口：时间来源，便于测试与审计时间字段。 */
export class Clock {
  /** 返回 UTC ISO-8601 时间（秒精度，如 2026-12-30T10:00:00Z）。 */
  nowIso() {
    throw new Error('Clock.nowIso is not implemented');
  }
}
