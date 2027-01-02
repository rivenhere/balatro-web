import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, test } from 'bun:test';
import { Database } from 'bun:sqlite';

import { createApplication } from '../src/main.js';
import { SqliteDatabase } from '../src/adapters/persistence/sqlite/sqlite-database.js';
import { SqliteTicketRepository } from '../src/adapters/persistence/sqlite/sqlite-ticket-repository.js';
import { normalizeTicketCode } from '../src/domain/ticket.js';
import { submitTicket } from '../src/application/use-cases/submit-ticket.js';
import { viewTicketByCode } from '../src/application/use-cases/view-ticket-by-code.js';
import { adminReplyTicket } from '../src/application/use-cases/admin-reply-ticket.js';
import {
  InMemoryIdentity,
  InMemoryMailer,
  InMemorySettingsRepository,
  InMemoryTicketRepository,
  InMemoryUserRepository,
} from './helpers/fakes.js';

const NOW = '2027-01-02T03:00:00Z';

describe('anonymous ticket lookup code', () => {
  test('normalizeTicketCode accepts separators, case and Crockford look-alikes', () => {
    assert.equal(normalizeTicketCode('tk-0000i-0000l-0000o'), 'TK000010000100000');
    assert.equal(normalizeTicketCode(' TK 12345 67890 ABCDE '), 'TK1234567890ABCDE');
  });

  test('submit stores only the code hash; view returns message/reply without private fields', async () => {
    const tickets = new InMemoryTicketRepository();
    const settings = new InMemorySettingsRepository();
    const identity = new InMemoryIdentity();
    const users = new InMemoryUserRepository();
    const mailer = new InMemoryMailer();

    const created = await submitTicket({
      input: { message: 'Guest question', email: 'secret@test.co' },
      uid: null,
      cid: 'bal-guest',
      now: NOW,
      tickets,
      settings,
      identity,
      users,
    });
    assert.match(created.code, /^TK-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    const stored = tickets.findById(created.id);
    assert.equal(stored.codeHash, identity.hashToken(normalizeTicketCode(created.code)));
    assert.equal('code' in stored, false);

    await adminReplyTicket({ input: { id: created.id, reply: 'Admin answer' }, now: NOW, tickets, mailer });

    const viewed = await viewTicketByCode({
      input: { code: created.code.toLowerCase(), username: '' },
      now: NOW,
      tickets,
      users,
      identity,
    });
    assert.equal(viewed.ok, true);
    assert.equal(viewed.ticket.message, 'Guest question');
    assert.equal(viewed.ticket.reply, 'Admin answer');
    assert.equal(viewed.ticket.has_uid, false);
    assert.equal('email' in viewed.ticket, false);
    assert.equal('uid' in viewed.ticket, false);
    assert.equal('guestCid' in viewed.ticket, false);
    assert.equal('codeHash' in viewed.ticket, false);
    assert.equal(tickets.findById(created.id).readAt, NOW);
  });

  test('account tickets require the matching login username; legacy rows have no lookup code', async () => {
    const tickets = new InMemoryTicketRepository();
    const settings = new InMemorySettingsRepository();
    const identity = new InMemoryIdentity();
    const users = new InMemoryUserRepository();
    const uid = users.create({ username: 'Alice_1', nickname: 'Alice', email: 'a@test.co', passSalt: 's', passHash: 'h', now: NOW });

    const created = await submitTicket({
      input: { message: 'Account question', name: 'Spoofed' },
      uid,
      now: NOW,
      tickets,
      settings,
      identity,
      users,
    });
    const args = { now: NOW, tickets, users, identity };
    await assert.rejects(
      () => viewTicketByCode({ ...args, input: { code: created.code, username: '' } }),
      /invalid ticket code/,
    );
    await assert.rejects(
      () => viewTicketByCode({ ...args, input: { code: created.code, username: 'alice_2' } }),
      /invalid ticket code/,
    );
    await assert.rejects(
      () => viewTicketByCode({ ...args, input: { code: 'TK-AAAAA-BBBBB-CCCCC', username: 'alice_1' } }),
      /invalid ticket code/,
    );
    await assert.rejects(
      () => viewTicketByCode({ ...args, input: { code: 'short', username: 'alice_1' } }),
      /invalid ticket code/,
    );
    const viewed = await viewTicketByCode({ ...args, input: { code: created.code, username: 'ALICE_1' } });
    assert.equal(viewed.ticket.message, 'Account question');
    assert.equal(viewed.ticket.name, 'Alice');
    assert.equal(viewed.ticket.has_uid, true);

    // Legacy tickets created before the code column remain owner-only (no lookup code).
    tickets.create({ id: 'legacy-1', uid: null, guestCid: 'bal-old', name: 'Old', email: null, message: 'Hi', createdAt: NOW });
    assert.equal(tickets.findById('legacy-1').codeHash, undefined);
  });
});

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-ticket-code-'));
let app;
let base;

async function call(method, pathname, { headers = {}, json } = {}) {
  const res = await fetch(base + pathname, {
    method,
    headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  let body = null;
  try { body = await res.json(); } catch { }
  return { status: res.status, json: body, headers: res.headers };
}

describe('ticket lookup code over HTTP', () => {
  afterAll(async () => { if (app) await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

  test('guest ticket -> admin reply -> anonymous code lookup; account ticket requires username', async () => {
    app = createApplication({ argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0'] });
    const { port } = await app.server.start();
    base = `http://127.0.0.1:${port}`;

    const admin = await call('POST', '/api/local/session/register', {
      json: { username: 'owner1', nickname: 'Owner', password: 'password-1234' },
    });
    assert.equal(admin.status, 201);
    const adminCookie = admin.headers.get('set-cookie').split(';')[0];
    assert.equal((await call('PUT', '/api/local/admin/settings', {
      headers: { Cookie: adminCookie }, json: { ticket_email_enabled: true },
    })).status, 200);

    const guest = await call('POST', '/api/local/tickets', {
      json: { cid: 'bal-http-guest', message: 'HTTP guest question', email: 'guest@test.co' },
    });
    assert.equal(guest.status, 201);
    assert.match(guest.json.code, /^TK-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}$/);

    const adminList = await call('GET', '/api/local/admin/tickets', { headers: { Cookie: adminCookie } });
    const adminTicket = adminList.json.tickets.find((t) => t.id === guest.json.id);
    assert.equal(adminTicket.email, 'guest@test.co');

    const replied = await call('POST', '/api/local/admin/tickets/reply', {
      headers: { Cookie: adminCookie },
      json: { id: guest.json.id, reply: 'HTTP admin answer' },
    });
    assert.equal(replied.status, 200);

    const viewed = await call('POST', '/api/local/tickets/view', {
      json: { code: guest.json.code.toLowerCase(), username: '' },
    });
    assert.equal(viewed.status, 200);
    assert.equal(viewed.json.ticket.message, 'HTTP guest question');
    assert.equal(viewed.json.ticket.reply, 'HTTP admin answer');
    assert.equal('email' in viewed.json.ticket, false);
    assert.equal((await call('GET', '/api/local/tickets/unread?cid=bal-http-guest')).json.unread, 0);

    const bad = await call('POST', '/api/local/tickets/view', { json: { code: 'TK-00000-00000-00000', username: '' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error, 'invalid ticket code');

    const player = await call('POST', '/api/local/session/register', {
      json: { username: 'player1', nickname: 'PlayerOne', password: 'password-1234' },
    });
    assert.equal(player.status, 201);
    const playerCookie = player.headers.get('set-cookie').split(';')[0];
    const accTicket = await call('POST', '/api/local/tickets', {
      headers: { Cookie: playerCookie }, json: { message: 'HTTP account question' },
    });
    assert.equal(accTicket.status, 201);
    assert.equal((await call('POST', '/api/local/tickets/view', { json: { code: accTicket.json.code, username: '' } })).status, 400);
    assert.equal((await call('POST', '/api/local/tickets/view', { json: { code: accTicket.json.code, username: 'player1' } })).status, 200);
  });
});

describe('legacy database migration: tickets.code_hash', () => {
  test('opens an existing database whose tickets table predates code_hash', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-ticket-migrate-'));
    const file = path.join(dir, 'balatro.db');
    try {
      const raw = new Database(file);
      raw.exec(`
        CREATE TABLE tickets (
          id TEXT PRIMARY KEY,
          uid TEXT,
          guest_cid TEXT,
          name TEXT NOT NULL,
          email TEXT,
          message TEXT NOT NULL,
          reply TEXT,
          created_at TEXT NOT NULL,
          replied_at TEXT,
          read_at TEXT
        );
        INSERT INTO tickets(id, uid, guest_cid, name, email, message, reply, created_at, replied_at, read_at)
          VALUES ('old-1', NULL, 'bal-old', 'Old', NULL, 'Legacy question', 'Legacy reply', '2026-12-01', '2026-12-02', NULL);
      `);
      raw.close();

      const db = new SqliteDatabase(file);
      try {
        const cols = db.prepare('PRAGMA table_info(tickets)').all().map((col) => col.name);
        assert.equal(cols.includes('code_hash'), true);
        const indexes = db.prepare("PRAGMA index_list(tickets)").all().map((row) => row.name);
        assert.equal(indexes.includes('idx_tickets_code_hash'), true);
        const tickets = new SqliteTicketRepository({ db });
        const legacy = tickets.findById('old-1');
        assert.equal(legacy.message, 'Legacy question');
        assert.equal(legacy.reply, 'Legacy reply');
        assert.equal(tickets.findByCodeHash('missing'), null);
      } finally {
        db.close();
      }

      // reopening is idempotent
      const again = new SqliteDatabase(file);
      try {
        const cols = again.prepare('PRAGMA table_info(tickets)').all().map((col) => col.name);
        assert.equal(cols.filter((name) => name === 'code_hash').length, 1);
      } finally {
        again.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
