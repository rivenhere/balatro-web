import { ValidationError } from '../../domain/errors.js';
import {
  SAVE_SLOTS,
  revisionOf,
  validateSavePayload,
} from '../../domain/entities/save-snapshot.js';

/**
 * 用例：写回某个槽位的存档快照（基于该槽位版本标识的乐观锁）。
 * 业务规则：
 *   - 内容与当前槽位快照完全相同 → 幂等成功（响应丢失后的重试）；
 *   - 否则 expectedRevision 必须等于该槽位当前版本，否则冲突（不写入）；
 *   - 成功写入后返回新版本标识；槽位之间互不影响。
 */
export class PutSave {
  constructor({ saveRepository, clock }) {
    this.saveRepository = saveRepository;
    this.clock = clock;
  }

  execute({ slot, expectedRevision, payload }) {
    if (!SAVE_SLOTS.includes(slot)) throw new ValidationError('invalid slot');
    validateSavePayload(payload);

    const current = this.saveRepository.read(slot);
    const revision = revisionOf(payload);

    if (current.payload.equals(payload)) {
      return { status: 'saved', revision };
    }
    if (expectedRevision !== current.revision) {
      return { status: 'conflict' };
    }

    this.saveRepository.write({
      slot,
      payload,
      revision,
      updatedAt: this.clock.nowIso(),
    });
    return { status: 'saved', revision };
  }
}
