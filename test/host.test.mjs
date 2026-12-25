import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import {
  GLOBAL_NAME,
  MAX_STATUS_IDS,
  PLUGIN_HEADER,
  PLUGIN_HEADER_VALUE,
  ROUTE_PREFIX,
  apply,
  createHiddenWorkspacesHost,
  hiddenDomainSpec,
} from '../lib/host.js';

const OWNER = { principal: { kind: 'owner' } };
const USER = { principal: { kind: 'user' } };

class FakeTable {
  constructor(initial = {}) {
    this.records = new Map(Object.entries(initial).map(([key, value]) => [key, { ...value }]));
    this.puts = [];
    this.deleteManyCalls = [];
    this.failPut = null;
  }

  entries() {
    return this.records.entries();
  }

  async put(key, value) {
    this.puts.push([key, { ...value }]);
    if (this.failPut) throw this.failPut;
    this.records.set(key, { ...value });
  }

  async delete(key) {
    return this.records.delete(key);
  }

  async deleteMany(keys) {
    this.deleteManyCalls.push([...keys]);
    let count = 0;
    for (const key of keys) {
      if (this.records.delete(key)) count += 1;
    }
    return count;
  }
}

class FakeDomain {
  constructor(initial = {}) {
    this.hidden = new FakeTable(initial);
    this.closeCalls = 0;
  }

  table(name) {
    assert.equal(name, 'hidden');
    return this.hidden;
  }

  async close() {
    this.closeCalls += 1;
  }
}

class FakeRegistry {
  constructor(workspaces = []) {
    this.workspaces = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
    this.lookups = [];
  }

  get(id) {
    this.lookups.push(id);
    return this.workspaces.get(id);
  }
}

class FakeWebServer {
  constructor() {
    this.routes = new Map();
    this.registered = [];
  }

  register(route) {
    if (this.routes.has(route.path)) {
      throw new Error(`duplicate route ${route.path}`);
    }
    this.routes.set(route.path, route);
    this.registered.push(route);
    return () => {
      if (this.routes.get(route.path) === route) this.routes.delete(route.path);
    };
  }

  handler(path) {
    const route = this.routes.get(path);
    assert.ok(route, `missing route ${path}`);
    return route.handler;
  }
}

function makeCtx({ domain = null, workspaces = [] } = {}) {
  const webServer = new FakeWebServer();
  const workspaceRegistry = new FakeRegistry(workspaces);
  const eventListeners = new Map();
  const effects = [];
  const ctx = {
    webServer,
    workspaceRegistry,
    storageDomain: {
      openCalls: [],
      async open(spec) {
        this.openCalls.push(spec);
        if (domain === null) throw new Error('no backend');
        return domain;
      },
    },
    on(event, listener) {
      const set = eventListeners.get(event) ?? new Set();
      set.add(listener);
      eventListeners.set(event, set);
      return () => set.delete(listener);
    },
    effect(callback) {
      const disposer = callback();
      effects.push(disposer);
      return disposer;
    },
  };
  return { ctx, webServer, workspaceRegistry, eventListeners, effects };
}

class FakeReq extends Readable {
  constructor({ method = 'GET', url = '/', headers = {}, body = undefined } = {}) {
    super({ autoDestroy: false });
    this.method = method;
    this.url = url;
    this.headers = headers;
    this.body = body;
    this.sent = false;
  }

  _read() {
    if (this.sent) return;
    this.sent = true;
    if (this.body !== undefined) {
      this.push(typeof this.body === 'string' ? this.body : JSON.stringify(this.body));
    }
    if (this.method !== 'GET' || this.body !== undefined) this.push(null);
  }
}

class FakeRes extends EventEmitter {
  constructor() {
    super();
    this.status = undefined;
    this.headers = {};
    this.chunks = [];
    this.headersSent = false;
    this.writableEnded = false;
    this.destroyed = false;
  }

  writeHead(status, headers = {}) {
    assert.equal(this.headersSent, false, 'writeHead called twice');
    this.status = status;
    this.headers = { ...headers };
    this.headersSent = true;
    return this;
  }

  flushHeaders() {}

  write(chunk) {
    assert.equal(this.writableEnded, false, 'write after end');
    this.chunks.push(String(chunk));
    return true;
  }

  end(chunk) {
    if (this.writableEnded) return this;
    if (chunk !== undefined) this.write(chunk);
    this.writableEnded = true;
    this.emit('close');
    return this;
  }

  get body() {
    return this.chunks.join('');
  }

  json() {
    return JSON.parse(this.body);
  }
}

function makeHost({ domain = new FakeDomain(), workspaces = [], now = () => 1000, heartbeatMs = 25_000, epoch = 'epoch-1', cssPath } = {}) {
  const harness = makeCtx({ domain, workspaces });
  const host = createHiddenWorkspacesHost({
    ctx: harness.ctx,
    domain,
    now,
    epoch,
    heartbeatMs,
    ...(cssPath === undefined ? {} : { cssPath }),
    log: { warn() {} },
  });
  host.install();
  return { ...harness, domain, host };
}

async function request(webServer, { method = 'GET', path, headers = {}, body, peer = OWNER }) {
  const res = new FakeRes();
  const req = new FakeReq({ method, url: path, headers, body });
  await webServer.handler(path.split('?')[0])(req, res, peer);
  return res;
}

const postHeaders = {
  [PLUGIN_HEADER]: PLUGIN_HEADER_VALUE,
  'content-type': 'application/json',
};

test('initial snapshot is sorted, minimal and exposed by the state route', async () => {
  const domain = new FakeDomain({
    'ws-old': { hiddenAt: 100 },
    'ws-new': { hiddenAt: 300 },
    'ws-mid': { hiddenAt: 200 },
  });
  const { webServer, host } = makeHost({ domain, epoch: 'epoch-test' });

  assert.equal(host.stateSnapshot().epoch, 'epoch-test');
  assert.equal(host.stateSnapshot().revision, 0);
  assert.deepEqual(host.stateSnapshot().entries, [
    { workspaceId: 'ws-new', hiddenAt: 300 },
    { workspaceId: 'ws-mid', hiddenAt: 200 },
    { workspaceId: 'ws-old', hiddenAt: 100 },
  ]);
  for (const entry of host.stateSnapshot().entries) {
    assert.deepEqual(Object.keys(entry).sort(), ['hiddenAt', 'workspaceId']);
  }

  const res = await request(webServer, { path: `${ROUTE_PREFIX}/state` });
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.deepEqual(res.json(), { ok: true, data: host.stateSnapshot() });
  assert.equal(webServer.routes.size, 6);
  for (const route of webServer.registered) {
    assert.equal(route.kind, 'exact');
    assert.equal(route.auth, 'required');
  }
  await host.dispose();
});

test('hide persists only hiddenAt, is idempotent and rejects unknown workspaces', async () => {
  const domain = new FakeDomain();
  const workspaces = [
    { id: 'ws-a', async status() { return 'ok'; } },
    { id: 'ws-b', async status() { return 'ok'; } },
  ];
  let time = 1000;
  const { webServer, host } = makeHost({ domain, workspaces, now: () => ++time });

  const first = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/hide`,
    headers: postHeaders,
    body: { workspaceId: 'ws-a', title: 'must not be stored', sessionIds: ['s1'], path: 'C:\\x' },
  });
  assert.equal(first.status, 200);
  assert.equal(first.json().ok, true);
  assert.equal(first.json().data.revision, 1);
  assert.deepEqual(first.json().data.entries, [{ workspaceId: 'ws-a', hiddenAt: 1001 }]);
  assert.equal(domain.hidden.puts.length, 1);
  assert.deepEqual(domain.hidden.puts[0], ['ws-a', { hiddenAt: 1001 }]);
  assert.deepEqual(Object.keys(domain.hidden.records.get('ws-a')), ['hiddenAt']);

  const again = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/hide`,
    headers: postHeaders,
    body: { workspaceId: 'ws-a' },
  });
  assert.equal(again.status, 200);
  assert.equal(again.json().data.revision, 1);
  assert.equal(domain.hidden.puts.length, 1);

  const missing = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/hide`,
    headers: postHeaders,
    body: { workspaceId: 'ws-missing' },
  });
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.json(), {
    ok: false,
    error: { code: 'workspace-not-found', message: 'workspace "ws-missing" was not found' },
  });
  assert.equal(domain.hidden.puts.length, 1);

  const invalid = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/hide`,
    headers: postHeaders,
    body: { workspaceId: '   ' },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json().error.code, 'invalid-body');
  await host.dispose();
});

test('remove deletes existing keys once, ignores absent keys and is a no-op when nothing changes', async () => {
  const domain = new FakeDomain({
    'ws-a': { hiddenAt: 10 },
    'ws-b': { hiddenAt: 20 },
    'ws-c': { hiddenAt: 30 },
  });
  const { webServer, host } = makeHost({ domain });

  const removed = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/remove`,
    headers: postHeaders,
    body: { workspaceIds: ['ws-a', 'ws-missing', 'ws-a', 'ws-c'] },
  });
  assert.equal(removed.status, 200);
  assert.equal(removed.json().data.revision, 1);
  assert.deepEqual(removed.json().data.entries, [{ workspaceId: 'ws-b', hiddenAt: 20 }]);
  assert.deepEqual(domain.hidden.deleteManyCalls, [['ws-a', 'ws-c']]);

  const noop = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/remove`,
    headers: postHeaders,
    body: { workspaceIds: ['ws-a', 'ws-missing'] },
  });
  assert.equal(noop.status, 200);
  assert.equal(noop.json().data.revision, 1);
  assert.equal(domain.hidden.deleteManyCalls.length, 1);

  const empty = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/remove`,
    headers: postHeaders,
    body: { workspaceIds: [] },
  });
  assert.equal(empty.status, 200);
  assert.equal(empty.json().data.revision, 1);

  const bad = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/remove`,
    headers: postHeaders,
    body: { workspaceIds: 'ws-b' },
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.json().error.code, 'invalid-body');
  await host.dispose();
});

test('routes enforce owner peer, CSRF header, method and JSON body errors', async () => {
  const domain = new FakeDomain();
  const { webServer, host } = makeHost({ domain, workspaces: [{ id: 'ws-a' }] });

  const anonymous = await request(webServer, { path: `${ROUTE_PREFIX}/state`, peer: null });
  assert.equal(anonymous.status, 403);
  assert.equal(anonymous.json().error.code, 'forbidden');

  const nonOwner = await request(webServer, { path: `${ROUTE_PREFIX}/state`, peer: USER });
  assert.equal(nonOwner.status, 403);
  assert.equal(nonOwner.json().error.code, 'forbidden');

  const noCsrf = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/hide`,
    body: { workspaceId: 'ws-a' },
  });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.json().error.code, 'forbidden');
  assert.equal(domain.hidden.puts.length, 0);

  const wrongMethod = await request(webServer, {
    path: `${ROUTE_PREFIX}/hide`,
  });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.json().error.code, 'method-not-allowed');
  assert.equal(wrongMethod.headers.Allow, 'POST');

  const invalidJson = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/hide`,
    headers: postHeaders,
    body: '{bad',
  });
  assert.equal(invalidJson.status, 400);
  assert.equal(invalidJson.json().error.code, 'invalid-body');

  const arrayBody = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/hide`,
    headers: postHeaders,
    body: '[]',
  });
  assert.equal(arrayBody.status, 400);
  assert.equal(arrayBody.json().error.code, 'invalid-body');

  const tooLarge = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/hide`,
    headers: postHeaders,
    body: JSON.stringify({ workspaceId: 'ws-a', padding: 'x'.repeat(70_000) }),
  });
  assert.equal(tooLarge.status, 400);
  assert.equal(tooLarge.json().error.code, 'invalid-body');
  await host.dispose();
});

test('status distinguishes ok, missing-dir, unknown and missing registrations', async () => {
  const workspaces = [
    { id: 'ws-ok', async status() { return 'ok'; } },
    { id: 'ws-dir', async status() { return 'missing-dir'; } },
    { id: 'ws-throw', async status() { throw new Error('boom'); } },
    { id: 'ws-unknown', async status() { return 'weird'; } },
  ];
  const { webServer, host } = makeHost({ workspaces });

  const res = await request(webServer, {
    path: `${ROUTE_PREFIX}/status?ids=ws-ok,ws-dir,ws-throw,ws-unknown,ws-missing`,
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json().data, {
    statuses: {
      'ws-ok': { exists: true, status: 'ok' },
      'ws-dir': { exists: true, status: 'missing-dir' },
      'ws-throw': { exists: true, status: 'unknown' },
      'ws-unknown': { exists: true, status: 'unknown' },
      'ws-missing': { exists: false, status: 'missing' },
    },
  });

  const tooMany = Array.from({ length: MAX_STATUS_IDS + 1 }, (_, index) => `ws-${index}`).join(',');
  const limited = await request(webServer, {
    path: `${ROUTE_PREFIX}/status?ids=${tooMany}`,
  });
  assert.equal(limited.status, 400);
  assert.equal(limited.json().error.code, 'invalid-body');
  await host.dispose();
});

test('SSE sends the current snapshot, broadcasts mutations, pings and cleans up on close', async () => {
  const domain = new FakeDomain();
  const { webServer, host } = makeHost({
    domain,
    workspaces: [{ id: 'ws-a' }],
    heartbeatMs: 15,
  });

  const req = new FakeReq({ method: 'GET', url: `${ROUTE_PREFIX}/events` });
  const res = new FakeRes();
  await webServer.handler(`${ROUTE_PREFIX}/events`)(req, res, OWNER);
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'no-cache, no-transform');
  assert.equal(res.writableEnded, false);
  assert.ok(res.body.startsWith('retry: 2000\n\n'));
  assert.ok(res.body.includes(`data: ${JSON.stringify({ epoch: 'epoch-1', revision: 0, entries: [] })}\n\n`));

  const hideRes = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/hide`,
    headers: postHeaders,
    body: { workspaceId: 'ws-a' },
  });
  assert.equal(hideRes.status, 200);
  assert.ok(res.body.includes(`data: ${JSON.stringify(hideRes.json().data)}\n\n`));

  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.ok(res.body.includes(': ping\n\n'));

  res.emit('close');
  const afterClose = res.body.length;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(res.body.length, afterClose, 'heartbeat must stop after the last client leaves');
  assert.equal(res.writableEnded, true);
  await host.dispose();
});

test('dispose closes SSE clients, removes routes and the index listener, and closes storage once', async () => {
  const domain = new FakeDomain();
  const { ctx, webServer, eventListeners, host } = makeHost({ domain });
  const req = new FakeReq({ method: 'GET' });
  const res = new FakeRes();
  await webServer.handler(`${ROUTE_PREFIX}/events`)(req, res, OWNER);
  assert.equal(eventListeners.get('webserver/index-inject').size, 1);

  await host.dispose();
  assert.equal(res.writableEnded, true);
  assert.equal(webServer.routes.size, 0);
  assert.equal(eventListeners.get('webserver/index-inject').size, 0);
  assert.equal(domain.closeCalls, 1);

  await host.dispose();
  assert.equal(domain.closeCalls, 1);
  await assert.rejects(() => host.hide('ws-a'), (error) => error.code === 'storage-unavailable');

  // Reinstalling on the same webServer after dispose must not hit a duplicate route.
  const second = createHiddenWorkspacesHost({ ctx, domain: new FakeDomain(), epoch: 'epoch-2', log: { warn() {} } });
  second.install();
  assert.equal(webServer.routes.size, 6);
  await second.dispose();
});

test('index injection is owner-only and uses the live snapshot', async () => {
  const domain = new FakeDomain({ 'ws-a': { hiddenAt: 50 } });
  const { ctx, eventListeners, host } = makeHost({ domain, epoch: 'epoch-inject' });
  const listener = [...eventListeners.get('webserver/index-inject')][0];

  const ownerTable = [];
  listener(ownerTable, OWNER);
  assert.deepEqual(ownerTable, [{
    kind: 'global',
    name: GLOBAL_NAME,
    value: { epoch: 'epoch-inject', revision: 0, entries: [{ workspaceId: 'ws-a', hiddenAt: 50 }] },
  }]);

  const userTable = [];
  listener(userTable, USER);
  assert.deepEqual(userTable, []);

  await host.hide('ws-a');
  // Already hidden: the live snapshot remains revision 0 and inject reads it fresh.
  const freshTable = [];
  listener(freshTable, OWNER);
  assert.equal(freshTable[0].value.revision, 0);
  await host.dispose();
});

test('storage failure keeps the host mounted, fails writes cleanly and does not update memory', async () => {
  const domain = new FakeDomain();
  domain.hidden.failPut = new Error('disk full');
  const { webServer, host } = makeHost({ domain, workspaces: [{ id: 'ws-a' }] });

  const res = await request(webServer, {
    method: 'POST',
    path: `${ROUTE_PREFIX}/hide`,
    headers: postHeaders,
    body: { workspaceId: 'ws-a' },
  });
  assert.equal(res.status, 500);
  assert.deepEqual(res.json(), { ok: false, error: { code: 'internal', message: 'internal error' } });
  assert.equal(host.stateSnapshot().revision, 0);
  assert.deepEqual(host.stateSnapshot().entries, []);
  await host.dispose();
});

test('apply opens the domain, registers routes/effects, and serves CSS', async () => {
  const domain = new FakeDomain();
  const { ctx, webServer, effects } = makeCtx({ domain });
  await apply(ctx);
  assert.equal(ctx.storageDomain.openCalls.length, 1);
  assert.equal(ctx.storageDomain.openCalls[0], hiddenDomainSpec);
  assert.equal(hiddenDomainSpec.name, 'workspace_hide');
  assert.equal(hiddenDomainSpec.version, 1);
  assert.deepEqual(hiddenDomainSpec.tables.hidden.valueSchema.parse({ hiddenAt: 1 }), { hiddenAt: 1 });
  assert.throws(() => hiddenDomainSpec.tables.hidden.valueSchema.parse({ hiddenAt: -1 }));
  assert.equal(webServer.routes.size, 6);
  assert.equal(effects.length, 1);

  const css = await request(webServer, { path: `${ROUTE_PREFIX}/client.css` });
  assert.equal(css.status, 200);
  assert.equal(css.headers['content-type'], 'text/css; charset=utf-8');
  assert.equal(css.headers['cache-control'], 'no-cache');
  assert.ok(css.body.includes('dsh-hidden-workspaces'));

  await effects[0]();
  assert.equal(webServer.routes.size, 0);
  assert.equal(domain.closeCalls, 1);
});

test('apply stays mounted with storage-unavailable responses when the domain cannot open', async () => {
  const { ctx, webServer, effects, eventListeners } = makeCtx({ domain: null });
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    await apply(ctx);
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(webServer.routes.size, 6);
  const state = await request(webServer, { path: `${ROUTE_PREFIX}/state` });
  assert.equal(state.status, 503);
  assert.deepEqual(state.json(), {
    ok: false,
    error: { code: 'storage-unavailable', message: 'hidden workspace storage is unavailable' },
  });
  const inject = [];
  for (const listener of [...eventListeners.get('webserver/index-inject') ?? []]) listener(inject, OWNER);
  assert.deepEqual(inject, []);
  await effects[0]();
});
