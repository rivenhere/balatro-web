/**
 * 端口（Port）：应用层对外部能力的抽象，由 adapters/persistence 实现。
 * 方法均为同步（SQLite 适配器为同步 API，单进程内天然串行，保证乐观锁读改写原子性）。
 */
export class RunRepository {
  /** 保存一局成绩（仅当分数更高时覆盖），返回 { improved, best, rank }。 */
  saveBest(_run) {
    throw new Error('RunRepository.saveBest is not implemented');
  }

  /** 按分数降序返回前 limit 条领域记录。 */
  listTop(_limit) {
    throw new Error('RunRepository.listTop is not implemented');
  }

  /** 榜单总人数。 */
  count() {
    throw new Error('RunRepository.count is not implemented');
  }
}
