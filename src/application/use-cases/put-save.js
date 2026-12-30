import {
  revisionOf,
  validateSavePayload,
} from '../../domain/entities/save-snapshot.js';

/**
 * 用例：写回共享存档快照（基于版本标识的乐观锁）。
 * 业务规则：
 *   - 内容与当前快照完全相同 → 幂等成功（响应丢失后的重试）；
 *   - 否则 expectedRevision 必须等于当前版本，否则冲突（不写入）；
 *   - 成功写入后返回新版本标识。
 */
export class PutSave {
  constructor({ saveRepository, clock }) {
    this.saveRepository = saveRepository;
    this.clock = clock;
  }

  execute({ expectedRevision, payload }) {
    validateSavePayload(payload);

    const current = this.saveRepository.read();
    const revision = revisionOf(payload);

    if (current.payload.equals(payload)) {
      return { status: 'saved', revision };
    }
    if (expectedRevision !== current.revision) {
      return { status: 'conflict' };
    }

    this.saveRepository.write({
      payload,
      revision,
      updatedAt: this.clock.nowIso(),
    });
    return { status: 'saved', revision };
  }
}
