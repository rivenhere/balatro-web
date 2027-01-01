import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, test } from 'bun:test';

import { createApplication } from '../src/main.js';
import {
  SETTING_DEFAULTS,
  normalizeSetting,
  publicSettingsView,
  settingsView,
} from '../src/domain/settings.js';
import { getSettings } from '../src/application/use-cases/get-settings.js';
import { updateSettings } from '../src/application/use-cases/update-settings.js';
import { submitTicket } from '../src/application/use-cases/submit-ticket.js';
import { listMyTickets } from '../src/application/use-cases/list-my-tickets.js';
import { countUnreadTickets } from '../src/application/use-cases/count-unread-tickets.js';
import { markTicketRead } from '../src/application/use-cases/mark-ticket-read.js';
import { adminListTickets } from '../src/application/use-cases/admin-list-tickets.js';
import { adminReplyTicket } from '../src/application/use-cases/admin-reply-ticket.js';
import { adminDeleteTicket } from '../src/application/use-cases/admin-delete-ticket.js';
import {
  InMemoryIdentity,
  InMemoryMailer,
  InMemorySettingsRepository,
  InMemoryTicketRepository,
  InMemoryUserRepository,
} from './helpers/fakes.js';

const NOW = '2026-12-30T10:00:00Z';

describe('settings domain & use cases', () => {
  test('defaults, normalization and validation', () => {
    assert.equal(normalizeSetting('reg_mode', 'invite'), 'invite');
    assert.equal(normalizeSetting('delete_grace_days', '3'), '3');
    assert.equal(normalizeSetting('rename_cooldown_days', '0'), '0');
    assert.equal(normalizeSetting('rename_cooldown_days', '14'), '14');
    assert.equal(normalizeSetting('online_board_enabled', true), '1');
    assert.equal(normalizeSetting('online_board_enabled', false), '0');
    assert.equal(normalizeSetting('online_board_enabled', '0'), '0');
    assert.equal(normalizeSetting('ticket_email_enabled', true), '1');
    assert.equal(normalizeSetting('smtp_secure', false), '0');
    assert.throws(() => normalizeSetting('reg_mode', 'bogus'), /invalid/);
    assert.throws(() => normalizeSetting('delete_grace_days', 0), /invalid/);
    assert.throws(() => normalizeSetting('delete_grace_days', 366), /invalid/);
    assert.throws(() => normalizeSetting('rename_cooldown_days', -1), /invalid/);
    assert.throws(() => normalizeSetting('rename_cooldown_days', 366), /invalid/);
    // the online board address is a fixed constant now: the old URL setting is rejected
    assert.throws(() => normalizeSetting('online_api_base', 'https://balatro.example.com'), /unknown/);
    assert.throws(() => normalizeSetting('online_board_enabled', 'maybe'), /invalid/);
    assert.throws(() => normalizeSetting('smtp_port', 70000), /invalid/);
    assert.throws(() => normalizeSetting('unknown_key', 'x'), /unknown/);
    assert.deepEqual(settingsView(SETTING_DEFAULTS), {
      reg_mode: 'open',
      delete_grace_days: 7,
      rename_cooldown_days: 7,
      online_board_enabled: true,
      ticket_email_enabled: false,
      smtp_host: '',
      smtp_port: 587,
      smtp_secure: false,
      smtp_user: '',
      smtp_pass_set: false,
      smtp_from: '',
    });
    assert.equal('smtp_pass' in publicSettingsView(SETTING_DEFAULTS), false);
  });

  test('updateSettings writes only known normalized keys and never returns smtp_pass', async () => {
    const settings = new InMemorySettingsRepository();
    const first = await updateSettings({
      input: { reg_mode: 'invite', delete_grace_days: '14', smtp_host: 'mail.local', smtp_pass: 's3cret' },
      now: NOW,
      settings,
    });
    assert.equal(first.settings.reg_mode, 'invite');
    assert.equal(first.settings.delete_grace_days, 14);
    assert.equal(first.settings.smtp_pass_set, true);
    assert.equal('smtp_pass' in first.settings, false);
    assert.equal(settings.get('smtp_pass'), 's3cret');

    // blank password leaves the stored one intact; invalid patch is rejected
    const second = await updateSettings({ input: { smtp_pass: '', smtp_port: 465 }, now: NOW, settings });
    assert.equal(second.settings.smtp_port, 465);
    assert.equal(settings.get('smtp_pass'), 's3cret');
    await assert.rejects(() => updateSettings({ input: { reg_mode: 'nope' }, now: NOW, settings }), /invalid/);

    const read = await getSettings({ settings });
    assert.equal(read.settings.smtp_pass_set, true);
  });
});

describe('ticket use cases (in-memory fakes)', () => {
  test('submit -> admin reply -> unread badge -> mark read -> delete, with optional mail', async () => {
    const tickets = new InMemoryTicketRepository();
    const settings = new InMemorySettingsRepository();
    const mailer = new InMemoryMailer();
    const identity = new InMemoryIdentity();

    const created = await submitTicket({
      input: { message: 'Help with P3', email: 'p@test.co' },
      uid: null, cid: 'bal-1234', now: NOW, tickets, settings, identity,
    });
    const id = created.id;
    // email setting off → email is ignored
    assert.equal(tickets.findById(id).email, null);

    await settings.set('ticket_email_enabled', '1', NOW);
    const withEmail = await submitTicket({
      input: { message: 'Notify me', email: 'p@test.co' },
      uid: null, cid: 'bal-1234', now: NOW, tickets, settings, identity,
    });
    assert.equal(tickets.findById(withEmail.id).email, 'p@test.co');

    const listed = await adminListTickets({ tickets });
    assert.equal(listed.pending, 2);
    assert.equal(listed.tickets.length, 2);

    // SMTP not configured: reply still succeeds and no mail is attempted
    const reply1 = await adminReplyTicket({ input: { id, reply: 'Try P2' }, now: NOW, tickets, mailer });
    assert.equal(reply1.mailError, null);
    assert.equal(mailer.sent.length, 0);
    assert.equal((await countUnreadTickets({ cid: 'bal-1234', tickets })).unread, 1);

    // SMTP configured: notification is sent for tickets with an email
    mailer.configured = true;
    await settings.set('smtp_host', 'mail.local', NOW);
    await settings.set('smtp_from', 'admin@local', NOW);
    const reply2 = await adminReplyTicket({ input: { id: withEmail.id, reply: 'Sure' }, now: NOW, tickets, mailer });
    assert.equal(reply2.mailError, null);
    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0].to, 'p@test.co');

    // owner sees both, unread badge clears when read
    const mine = await listMyTickets({ cid: 'bal-1234', tickets });
    assert.equal(mine.tickets.length, 2);
    assert.equal(mine.unread, 2);
    await markTicketRead({ id, cid: 'bal-1234', now: NOW, tickets });
    assert.equal((await listMyTickets({ cid: 'bal-1234', tickets })).unread, 1);
    await assert.rejects(
      () => markTicketRead({ id: withEmail.id, cid: 'bal-OTHER', now: NOW, tickets }),
      /unauthorized/,
    );

    await adminDeleteTicket({ id, tickets });
    assert.equal((await adminListTickets({ tickets })).tickets.length, 1);
  });

  test('account tickets take the sender nickname from the account, not client input', async () => {
    const tickets = new InMemoryTicketRepository();
    const settings = new InMemorySettingsRepository();
    const identity = new InMemoryIdentity();
    const users = new InMemoryUserRepository();
    users.create({ uid: 'uid-tk', nickname: 'Alice', email: null, passSalt: 's', passHash: 'h', createdAt: NOW, updatedAt: NOW });

    const created = await submitTicket({
      input: { message: 'Hi', name: 'Spoofed' },
      uid: 'uid-tk', cid: 'bal-1234', now: NOW, tickets, settings, identity, users,
    });
    const t = tickets.findById(created.id);
    assert.equal(t.uid, 'uid-tk');
    assert.equal(t.guestCid, null);
    assert.equal(t.name, 'Alice');

    const listed = await adminListTickets({ tickets, users });
    assert.equal(listed.tickets[0].uid, 'uid-tk');
    assert.equal(listed.tickets[0].name, 'Alice');

    // Deleted accounts keep their tickets, but only the original uid is shown — the stored
    // nickname must not linger because nicknames are unique and get released on purge.
    users.purge('uid-tk');
    const afterPurge = await adminListTickets({ tickets, users });
    assert.equal(afterPurge.tickets.length, 1);
    assert.equal(afterPurge.tickets[0].uid, 'uid-tk');
    assert.equal(afterPurge.tickets[0].name, null);
  });
});

// ---------------------------------------------------------------------------
// HTTP surface (real Express app, SQLite database)
// ---------------------------------------------------------------------------

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-settings-tickets-test-'));
const app = createApplication({ argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0'] });
const { port } = await app.server.start();
const base = `http://127.0.0.1:${port}`;

afterAll(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function call(method, pathname, { json, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    init.headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(base + pathname, init);
  const raw = Buffer.from(await response.arrayBuffer());
  let parsed = null;
  if ((response.headers.get('content-type') || '').includes('application/json')) {
    try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = null; }
  }
  return { status: response.status, headers: response.headers, json: parsed };
}

describe('settings and tickets over HTTP', () => {
  let adminCookie = null;

  test('first account is admin and settings are stored in the database', async () => {
    const reg = await call('POST', '/api/local/session/register', { json: { username: 'cfgowner', nickname: 'CfgOwner', password: 'cfg-password-123' } });
    assert.equal(reg.status, 201);
    adminCookie = reg.headers.get('set-cookie').split(';')[0];

    const before = await call('GET', '/api/local/admin/settings', { headers: { Cookie: adminCookie } });
    assert.equal(before.status, 200);
    assert.equal(before.json.settings.reg_mode, 'open');
    assert.equal(before.json.settings.smtp_pass_set, false);

    // anonymous & non-admin cannot change settings (already enforced by guarded())
    assert.equal((await call('PUT', '/api/local/admin/settings', { json: { reg_mode: 'invite' } })).status, 401);

    const saved = await call('PUT', '/api/local/admin/settings', {
      headers: { Cookie: adminCookie },
      json: {
        reg_mode: 'invite',
        delete_grace_days: 3,
        ticket_email_enabled: true,
        smtp_host: 'smtp.local',
        smtp_port: 465,
        smtp_secure: true,
        smtp_user: 'bot',
        smtp_pass: 'pw',
        smtp_from: 'bot@local.test',
      },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.settings.delete_grace_days, 3);
    assert.equal(saved.json.settings.smtp_pass_set, true);
    assert.equal('smtp_pass' in saved.json.settings, false);

    const status = await call('GET', '/api/local/status');
    assert.equal(status.json.reg_mode, 'invite');
    assert.equal(status.json.delete_grace_days, 3);
    assert.equal(status.json.ticket_email_enabled, true);
    assert.equal(status.json.smtp_configured, true);

    const invalid = await call('PUT', '/api/local/admin/settings', {
      headers: { Cookie: adminCookie }, json: { delete_grace_days: 999 },
    });
    assert.equal(invalid.status, 400);
  });

  test('guest ticket -> admin reply -> unread count -> read', async () => {
    const posted = await call('POST', '/api/local/tickets', {
      json: { cid: 'bal-cid-001', name: 'GuestA', message: 'Hello admin', email: 'guest@test.co' },
    });
    assert.equal(posted.status, 201);

    const adminList = await call('GET', '/api/local/admin/tickets', { headers: { Cookie: adminCookie } });
    assert.equal(adminList.status, 200);
    assert.equal(adminList.json.pending, 1);
    const ticket = adminList.json.tickets[0];
    assert.equal(ticket.email, 'guest@test.co');

    const unreadBefore = await call('GET', '/api/local/tickets/unread?cid=bal-cid-001');
    assert.equal(unreadBefore.json.unread, 0);

    const reply = await call('POST', '/api/local/admin/tickets/reply', {
      headers: { Cookie: adminCookie }, json: { id: ticket.id, reply: 'Hi there!' },
    });
    assert.equal(reply.status, 200);
    // smtp.local is not reachable, so mailError is reported but the reply itself is saved
    assert.equal(typeof reply.json.mailError, 'string');

    const unreadAfter = await call('GET', '/api/local/tickets/unread?cid=bal-cid-001');
    assert.equal(unreadAfter.json.unread, 1);
    assert.equal((await call('GET', '/api/local/tickets/unread?cid=bal-cid-OTHER')).json.unread, 0);

    const mine = await call('GET', '/api/local/tickets?cid=bal-cid-001');
    assert.equal(mine.json.tickets.length, 1);
    assert.equal(mine.json.tickets[0].reply, 'Hi there!');

    // a different guest device cannot mark it read
    assert.equal((await call('POST', '/api/local/tickets/read', {
      json: { id: ticket.id, cid: 'bal-cid-OTHER' },
    })).status, 401);
    assert.equal((await call('POST', '/api/local/tickets/read', {
      json: { id: ticket.id, cid: 'bal-cid-001' },
    })).status, 200);
    assert.equal((await call('GET', '/api/local/tickets/unread?cid=bal-cid-001')).json.unread, 0);

    const deleted = await call('POST', '/api/local/admin/tickets/delete', {
      headers: { Cookie: adminCookie }, json: { id: ticket.id },
    });
    assert.equal(deleted.status, 200);
    assert.equal((await call('GET', '/api/local/tickets?cid=bal-cid-001')).json.tickets.length, 0);
  });

  test('admin tickets show the current nickname and fall back to the uid after the account is purged', async () => {
    const issued = await call('POST', '/api/local/admin/invites', { headers: { Cookie: adminCookie } });
    assert.equal(issued.status, 200);
    const bob = await call('POST', '/api/local/session/register', {
      json: { username: 'ticketuser', nickname: 'TicketUser', password: 'ticket-password-123', invite: issued.json.code },
    });
    assert.equal(bob.status, 201);
    assert.equal(bob.json.account.nickname, 'TicketUser');
    const bobCookie = bob.headers.get('set-cookie').split(';')[0];
    const bobUid = bob.json.account.uid;

    const posted = await call('POST', '/api/local/tickets', {
      headers: { Cookie: bobCookie }, json: { message: 'Hi from an account' },
    });
    assert.equal(posted.status, 201);

    const before = await call('GET', '/api/local/admin/tickets', { headers: { Cookie: adminCookie } });
    const beforeTicket = before.json.tickets.find((t) => t.id === posted.json.id);
    assert.equal(beforeTicket.uid, bobUid);
    assert.equal(beforeTicket.name, 'TicketUser');

    const purge = await call('POST', '/api/local/admin/accounts/purge', {
      headers: { Cookie: adminCookie }, json: { uid: bobUid },
    });
    assert.equal(purge.status, 200);

    // Ticket survives the purge; only its original uid identifies the sender now.
    const after = await call('GET', '/api/local/admin/tickets', { headers: { Cookie: adminCookie } });
    const afterTicket = after.json.tickets.find((t) => t.id === posted.json.id);
    assert.equal(afterTicket.uid, bobUid);
    assert.equal(afterTicket.name, null);

    await call('POST', '/api/local/admin/tickets/delete', {
      headers: { Cookie: adminCookie }, json: { id: posted.json.id },
    });
  });

  test('settings persist across restart (no env vars involved)', async () => {
    const reopened = createApplication({ argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0'] });
    const { port: p2 } = await reopened.server.start();
    try {
      const res = await (await fetch(`http://127.0.0.1:${p2}/api/local/status`)).json();
      assert.equal(res.reg_mode, 'invite');
      assert.equal(res.delete_grace_days, 3);
      assert.equal(res.ticket_email_enabled, true);
    } finally {
      await reopened.close();
    }
  });
});
