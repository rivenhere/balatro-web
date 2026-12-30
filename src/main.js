/**
 * 组合根（Composition Root）：唯一知道所有具体实现并完成依赖注入的地方。
 *
 * 分层与依赖方向（由内到外，外层依赖内层）：
 *   domain          纯业务实体/规则，不依赖任何框架或 Node API（node:crypto 仅用于 ETag 哈希）
 *   application     ports（仓储/时钟抽象）+ use-cases（业务编排），只依赖 domain
 *   adapters        http 控制器（与框架无关的响应 DTO）、sqlite 仓储实现（实现 application 的 ports）
 *   infrastructure  Express 应用与 HTTP 服务器、SQLite 连接、配置、日志、系统时钟
 *   main.js         组装以上各层并启动进程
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

    // 仓储适配器（实现 application/ports）
    const runRepository = new SqliteRunRepository({ db });
    const progressRepository = new SqliteProgressRepository({ db });
    const saveRepository = new SqliteSaveRepository({ db });

    // 用例（依赖端口，不依赖具体实现）
    const getStatus = new GetStatus({ version: config.version });
    const submitRun = new SubmitRun({ runRepository, clock });
    const listLeaderboard = new ListLeaderboard({ runRepository });
    const submitProgress = new SubmitProgress({ progressRepository, clock });
    const listProgress = new ListProgress({ progressRepository });
    const getSave = new GetSave({ saveRepository });
    const putSave = new PutSave({ saveRepository, clock });

    // 接口适配器：与框架无关的控制器
    const controllers = {
      status: new StatusController({ getStatus }),
      leaderboard: new LeaderboardController({ listLeaderboard, submitRun, logger }),
      progress: new ProgressController({ listProgress, submitProgress, logger }),
      save: new SaveController({ getSave, putSave, logger }),
    };

    // 基础设施：Express 应用（接口 + 静态站点）与 HTTP 服务器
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
