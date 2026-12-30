/** 端口：分槽位存档快照存储（槽位 0..3 各自独立版本标识）。 */
export class SaveRepository {
  /** 读取指定槽位快照，返回 { payload: Buffer, revision: string }；无记录时返回空快照。 */
  read(_slot) {
    throw new Error('SaveRepository.read is not implemented');
  }

  /** 无条件写入指定槽位快照 { slot, payload, revision, updatedAt }（并发控制由应用层负责）。 */
  write(_snapshot) {
    throw new Error('SaveRepository.write is not implemented');
  }
}
