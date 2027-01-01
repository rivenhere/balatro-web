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
import { SqliteInviteRepository } from './adapters/persistence/sqlite/sqlite-invite-repository.js';
import { SqliteProgressRepository } from './adapters/persistence/sqlite/sqlite-progress-repository.js';
import { SqliteRunRepository } from './adapters/persistence/sqlite/sqlite-run-repository.js';
import { SqliteSaveRepository } from './adapters/persistence/sqlite/sqlite-save-repository.js';
import { SqliteSessionRepository } from './adapters/persistence/sqlite/sqlite-session-repository.js';
import { SqliteSettingsRepository } from './adapters/persistence/sqlite/sqlite-settings-repository.js';
import { SqliteTicketRepository } from './adapters/persistence/sqlite/sqlite-ticket-repository.js';
import { createSmtpMailer } from './infrastructure/email/smtp-mailer.js';
import { SqliteUserProgressRepository } from './adapters/persistence/sqlite/sqlite-user-progress-repository.js';
import { SqliteUserRepository } from './adapters/persistence/sqlite/sqlite-user-repository.js';
import { SqliteUserRunRepository } from './adapters/persistence/sqlite/sqlite-user-run-repository.js';
import { SqliteUserSaveRepository } from './adapters/persistence/sqlite/sqlite-user-save-repository.js';

import { createLocalApiController } from './adapters/http/controllers/local-api-controller.js';
import { createAdminApiController } from './adapters/http/controllers/admin-api-controller.js';

import {
  createInviteCode,
  createSessionToken,
  createUid,
  createTicketId,
  decryptSeed,
  encryptSeed,
  generateIdentity,
  hashToken,
  hexTokensEqual,
  publicKeyOf,
} from './infrastructure/crypto/identity.js';

import { cancelAccountDeletion } from './application/use-cases/cancel-account-deletion.js';
import { adminDeleteScore } from './application/use-cases/admin-delete-score.js';
import { adminDeleteTicket } from './application/use-cases/admin-delete-ticket.js';
import { adminListScores } from './application/use-cases/admin-list-scores.js';
import { adminListTickets } from './application/use-cases/admin-list-tickets.js';
import { adminPurgeAccount } from './application/use-cases/admin-purge-account.js';
import { adminReplyTicket } from './application/use-cases/admin-reply-ticket.js';
import { countUnreadTickets } from './application/use-cases/count-unread-tickets.js';
import { getSession } from './application/use-cases/get-session.js';
import { getSettings } from './application/use-cases/get-settings.js';
import { getSave } from './application/use-cases/get-save.js';
import { getStatus } from './application/use-cases/get-status.js';
import { issueInvite } from './application/use-cases/issue-invite.js';
import { listAccounts } from './application/use-cases/list-accounts.js';
import { listInvites } from './application/use-cases/list-invites.js';
import { listMyTickets } from './application/use-cases/list-my-tickets.js';
import { listLeaderboard } from './application/use-cases/list-leaderboard.js';
import { listProgress } from './application/use-cases/list-progress.js';
import { login } from './application/use-cases/login.js';
import { logout } from './application/use-cases/logout.js';
import { markTicketRead } from './application/use-cases/mark-ticket-read.js';
import { putSave } from './application/use-cases/put-save.js';
import { regenerateRecoveryCode } from './application/use-cases/regenerate-recovery-code.js';
import { register } from './application/use-cases/register.js';
import { requestAccountDeletion } from './application/use-cases/request-account-deletion.js';
import { purgeExpiredAccounts } from './application/use-cases/purge-expired-accounts.js';
import { submitProgress } from './application/use-cases/submit-progress.js';
import { submitRun } from './application/use-cases/submit-run.js';
import { submitTicket } from './application/use-cases/submit-ticket.js';
import { updateSettings } from './application/use-cases/update-settings.js';

// Identity adapter (infrastructure/crypto), exposed as the IdentityProvider port shape
const identity = {
  generate: generateIdentity,
  publicKeyOf,
  encryptSeed,
  decryptSeed,
  createSessionToken,
  createUid,
  createInviteCode,
  createTicketId,
  hashToken,
  hexTokensEqual,
};

export function createApplication({ argv = process.argv.slice(2), config: configOverride = null } = {}) {
  const config = configOverride ?? loadConfig(argv);
  fs.mkdirSync(config.dataDir, { recursive: true });

  const db = new SqliteDatabase(path.join(config.dataDir, 'balatro.db'));
  try {
    const clock = new SystemClock();
    const logger = new ConsoleLogger();

    // Repository adapters (implement application/ports)
    const runs = new SqliteRunRepository({ db });
    const progress = new SqliteProgressRepository({ db });
    const saves = new SqliteSaveRepository({ db });
    const users = new SqliteUserRepository({ db });
    const sessions = new SqliteSessionRepository({ db });
    const settings = new SqliteSettingsRepository({ db });
    const tickets = new SqliteTicketRepository({ db });
    const mailer = createSmtpMailer({ settings });
    const invites = new SqliteInviteRepository({ db });
    const userRuns = new SqliteUserRunRepository({ db });
    const userProgress = new SqliteUserProgressRepository({ db });
    const userSaves = new SqliteUserSaveRepository({ db });

    // Use cases (depend on ports, not concrete implementations)
    const useCases = {
      getStatus: (args = {}) => getStatus({
        version: config.version,
        regMode: settings.get('reg_mode'),
        graceDays: Number(settings.get('delete_grace_days')),
        ticketEmailEnabled: settings.get('ticket_email_enabled') === '1',
        smtpConfigured: mailer.isConfigured(),
        ...args,
      }),
      listLeaderboard: (args = {}) => listLeaderboard({ ...args, runs, userRuns }),
      submitRun: (args) => submitRun({ ...args, runs, userRuns }),
      listProgress: (args = {}) => listProgress({ ...args, progress, userProgress }),
      submitProgress: (args) => submitProgress({ ...args, progress, userProgress }),
      getSave: (args = {}) => getSave({ ...args, saves, userSaves }),
      putSave: (args) => putSave({ ...args, saves, userSaves }),
      register: (args) => register({ ...args, users, sessions, invites, identity, regMode: settings.get('reg_mode') }),
      login: (args) => login({ ...args, users, sessions, identity }),
      getSession: (args) => getSession({ ...args, users, sessions, identity }),
      logout: (args) => logout({ ...args, sessions, identity }),
      regenerateRecoveryCode: (args) => regenerateRecoveryCode({ ...args, users, identity }),
      requestAccountDeletion: (args) => requestAccountDeletion({ ...args, users, sessions, graceDays: Number(settings.get('delete_grace_days')) }),
      cancelAccountDeletion: (args) => cancelAccountDeletion({ ...args, users }),
      purgeExpiredAccounts: (args) => purgeExpiredAccounts({ ...args, users }),
      listInvites: (args) => listInvites({ ...args, invites }),
      issueInvite: (args) => issueInvite({ ...args, invites, identity }),
      listAccounts: (args) => listAccounts({ ...args, users }),
      adminPurgeAccount: (args) => adminPurgeAccount({ ...args, users }),
      adminListScores: (args) => adminListScores({ ...args, runs, progress, userRuns, userProgress }),
      adminDeleteScore: (args) => adminDeleteScore({ ...args, runs, progress, userRuns, userProgress }),
      getSettings: (args) => getSettings({ ...args, settings }),
      updateSettings: (args) => updateSettings({ ...args, settings }),
      adminListTickets: (args) => adminListTickets({ ...args, tickets }),
      adminReplyTicket: (args) => adminReplyTicket({ ...args, tickets, mailer, logger }),
      adminDeleteTicket: (args) => adminDeleteTicket({ ...args, tickets }),
      listMyTickets: (args) => listMyTickets({ ...args, tickets }),
      countUnreadTickets: (args) => countUnreadTickets({ ...args, tickets }),
      submitTicket: (args) => submitTicket({ ...args, tickets, settings, identity }),
      markTicketRead: (args) => markTicketRead({ ...args, tickets }),
    };

    // Interface adapters: framework-agnostic controllers
    const controllers = createLocalApiController({
      useCases,
      clock,
      logger,
    });
    const adminControllers = createAdminApiController({
      useCases,
      clock,
      logger,
    });

    // Infrastructure: Express app (API + static site) and HTTP server
    const app = createExpressApp({ controllers, adminControllers, webDir: config.webDir, logger });
    const server = new HttpServer({ app, host: config.host, port: config.port });

    // Periodic sweep: purge accounts whose deletion grace period expired (boot + every 6h)
    const sweep = async () => {
      try {
        const result = await useCases.purgeExpiredAccounts({ now: clock.nowIso() });
        if (result.purged > 0) logger.info(`purged ${result.purged} expired account(s)`);
      } catch (error) {
        logger.error(`account purge sweep failed: ${error.stack || error.message}`);
      }
    };
    const purgeTimer = setInterval(sweep, 6 * 3600 * 1000);
    if (typeof purgeTimer.unref === 'function') purgeTimer.unref();

    return {
      config,
      logger,
      server,
      ready: sweep(),
      async close() {
        clearInterval(purgeTimer);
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
