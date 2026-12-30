import { Clock } from '../../src/application/ports/clock.js';
import { ProgressRepository } from '../../src/application/ports/progress-repository.js';
import { RunRepository } from '../../src/application/ports/run-repository.js';
import { SaveRepository } from '../../src/application/ports/save-repository.js';
import {
  EMPTY_SAVE,
  revisionOf,
} from '../../src/domain/entities/save-snapshot.js';

export class FixedClock extends Clock {
  constructor(iso = '2026-12-30T10:00:00Z') {
    super();
    this.iso = iso;
  }

  nowIso() {
    return this.iso;
  }
}

export class InMemoryRunRepository extends RunRepository {
  constructor() {
    super();
    this.runs = new Map();
  }

  saveBest(run) {
    const previous = this.runs.get(run.name);
    const improved = previous === undefined || run.score > previous.score;
    if (improved) this.runs.set(run.name, run);
    const best = this.runs.get(run.name).score;
    const better = [...this.runs.values()].filter((item) => item.score > best).length;
    return { improved, best, rank: 1 + better };
  }

  listTop(limit) {
    return [...this.runs.values()]
      .sort((a, b) => b.score - a.score || (a.updatedAt < b.updatedAt ? -1 : 1))
      .slice(0, limit);
  }

  count() {
    return this.runs.size;
  }
}

export class InMemoryProgressRepository extends ProgressRepository {
  constructor() {
    super();
    this.records = new Map();
  }

  upsert(record) {
    this.records.set(record.name, record);
  }

  listPayloads() {
    return [...this.records.values()].map((record) => record.payload);
  }
}

export class InMemorySaveRepository extends SaveRepository {
  constructor() {
    super();
    this.snapshots = new Map();
    this.writes = 0;
  }

  read(slot) {
    const snapshot = this.snapshots.get(slot);
    if (snapshot === undefined) {
      const payload = Buffer.from(EMPTY_SAVE);
      return { payload, revision: revisionOf(payload) };
    }
    return {
      payload: Buffer.from(snapshot.payload),
      revision: snapshot.revision,
    };
  }

  write({ slot, payload, revision }) {
    this.writes += 1;
    this.snapshots.set(slot, { payload: Buffer.from(payload), revision });
  }
}
