/**
 * Composition Root: the only place that knows all concrete implementations and wires dependencies.
 *
 * Layers and dependency direction (inside out; outer layers depend on inner ones):
 *   domain          pure business entities/rules, no framework or runtime APIs (node:crypto only for ETag hashing)
 *   application     ports (repository/clock abstractions) + use-cases (orchestration), depends only on domain
 *   adapters        http controllers (framework-agnostic response DTOs), sqlite repositories (implement application ports)
 *   infrastructure  Express app and HTTP server, SQLite connection, config, logging, system clock
 *   main.js         wires all layers and starts the process
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SystemClock } from './infrastructure/clock/system-clock.js';
import { loadConfig } from './infrastructure/config.js';
import { createExpressApp } from './infrastructure/http/express-app.js';
import { HttpServer } from './infrastructure/http/http-server.js';
import { ConsoleLogger } from './infrastructure/logging/console-logger.js';

import { SqliteDatabase } from './adapters/persistence/sqlite/sqlite-database.js';
import { SqliteProgressRepository } from './adapters/persistence/sqlite/sqlite-progress-repository.js';
import { SqliteRunRepository } from './adapters/persistence/sqlite/sqlite-run-repository.js';
import { SqliteSaveRepository } from './adapters/persistence/sqlite/sqlite-save-repository.js';

import { LeaderboardController } from './adapters/http/controllers/leaderboard-controller.js';
import { ProgressController } from './adapters/http/controllers/progress-controller.js';
import { SaveController } from './adapters/http/controllers/save-controller.js';
import { StatusController } from './adapters/http/controllers/status-controller.js';

import { GetSave } from './application/use-cases/get-save.js';
import { GetStatus } from './application/use-cases/get-status.js';
import { ListLeaderboard } from './application/use-cases/list-leaderboard.js';
import { ListProgress } from './application/use-cases/list-progress.js';
import { PutSave } from './application/use-cases/put-save.js';
import { SubmitProgress } from './application/use-cases/submit-progress.js';
import { SubmitRun } from './application/use-cases/submit-run.js';

export function createApplication({ env = process.env } = {}) {
  const config = loadConfig(env);
  fs.mkdirSync(config.dataDir, { recursive: true });

  const db = new SqliteDatabase(path.join(config.dataDir, 'balatro.db'));
  try {
    const clock = new SystemClock();
    const logger = new ConsoleLogger();

    // Repository adapters (implement application/ports)
    const runRepository = new SqliteRunRepository({ db });
    const progressRepository = new SqliteProgressRepository({ db });
    const saveRepository = new SqliteSaveRepository({ db });

    // Use cases (depend on ports, not concrete implementations)
    const getStatus = new GetStatus({ version: config.version });
    const submitRun = new SubmitRun({ runRepository, clock });
    const listLeaderboard = new ListLeaderboard({ runRepository });
    const submitProgress = new SubmitProgress({ progressRepository, clock });
    const listProgress = new ListProgress({ progressRepository });
    const getSave = new GetSave({ saveRepository });
    const putSave = new PutSave({ saveRepository, clock });

    // Interface adapters: framework-agnostic controllers
    const controllers = {
      status: new StatusController({ getStatus }),
      leaderboard: new LeaderboardController({ listLeaderboard, submitRun, logger }),
      progress: new ProgressController({ listProgress, submitProgress, logger }),
      save: new SaveController({ getSave, putSave, logger }),
    };

    // Infrastructure: Express app (API + static site) and HTTP server
    const app = createExpressApp({ controllers, webDir: config.webDir, logger });
    const server = new HttpServer({ app, host: config.host, port: config.port });

    return {
      config,
      logger,
      server,
      async close() {
        await server.stop();
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function main() {
  let app;
  try {
    app = createApplication();
    const { host, port } = await app.server.start();
    app.logger.info(
      `Balatro local server v${app.config.version} listening on ${host}:${port} `
      + `(web=${app.config.webDir}, data=${app.config.dataDir})`,
    );
  } catch (error) {
    console.error(`Cannot start Balatro local server: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  const entry = path.resolve(process.argv[1]);
  const self = fileURLToPath(import.meta.url);
  return process.platform === 'win32'
    ? entry.toLowerCase() === self.toLowerCase()
    : entry === self;
}

if (isEntryPoint()) main();
