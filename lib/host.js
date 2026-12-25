/**
 * Host half of dsh-hidden-workspaces.
 *
 * Owns the only durable state: workspaceId -> { hiddenAt } in the
 * `workspace_hide` v1 storage domain. It exposes a small same-origin HTTP API
 * plus an SSE stream for browser Clients and never mutates DSH's official
 * workspace registry, session headers, or session logs.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';

export const ROUTE_PREFIX = '/api/dsh-hidden-workspaces';
export const PLUGIN_HEADER = 'x-dsh-plugin';
export const PLUGIN_HEADER_VALUE = 'dsh-hidden-workspaces';
export const GLOBAL_NAME = '__DSH_HIDDEN_WORKSPACES__';
export const HEARTBEAT_MS = 25_000;
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_REMOVE_IDS = 1_000;
export const MAX_STATUS_IDS = 500;
export const CLIENT_CSS_PATH = new URL('../client.css', import.meta.url);

const hiddenRecordSchema = z.object({
  hiddenAt: z.number().int().nonnegative(),
});

/** Domain declaration passed to ctx.storageDomain.open(). */
export const hiddenDomainSpec = {
  name: 'workspace_hide',
  version: 1,
  tables: {
    hidden: { valueSchema: hiddenRecordSchema },
  },
};

export class HttpError extends Error {
  constructor(status, code, message, headers = undefined) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isValidWorkspaceId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && value.trim().length > 0;
}

function isHiddenRecord(value) {
  return isPlainObject(value)
    && Number.isInteger(value.hiddenAt)
    && value.hiddenAt >= 0;
}

function fail(status, code, message, headers = undefined) {
  throw new HttpError(status, code, message, headers);
}

function sendJson(res, status, payload, headers = undefined) {
  const merged = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...(headers ?? {}),
  };
  res.writeHead(status, merged);
  res.end(JSON.stringify(payload));
}

function sendOk(res, data) {
  sendJson(res, 200, { ok: true, data });
}

function sendError(res, status, code, message, headers = undefined) {
  sendJson(res, status, { ok: false, error: { code, message } }, headers);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) fail(400, 'invalid-body', 'request body is too large');
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text === '') return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail(400, 'invalid-body', 'request body is not valid JSON');
  }
  if (!isPlainObject(parsed)) fail(400, 'invalid-body', 'request body must be a JSON object');
  return parsed;
}

function requireMethod(req, allowed) {
  if (req.method !== allowed) {
    fail(405, 'method-not-allowed', `${allowed} only`, { Allow: allowed });
  }
}

function sortEntries(entries) {
  return [...entries]
    .map(([workspaceId, hiddenAt]) => ({ workspaceId, hiddenAt }))
    .sort((left, right) => right.hiddenAt - left.hiddenAt
      || left.workspaceId.localeCompare(right.workspaceId));
}

/**
 * Create one host instance without registering it on Cordis. The returned
 * object is also used by the Node test harness with fake services.
 */
export function createHiddenWorkspacesHost(options) {
  const {
    ctx,
    now = Date.now,
    epoch = randomUUID(),
    heartbeatMs = HEARTBEAT_MS,
    cssPath = CLIENT_CSS_PATH,
    log = console,
  } = options;
  let domain = options.domain ?? null;

  const registry = ctx?.workspaceRegistry;
  const webServer = ctx?.webServer;
  const entries = new Map();
  const clients = new Set();
  const routeDisposers = [];
  let revision = 0;
  let storageReady = false;
  let disposed = false;
  let heartbeatTimer;
  let indexListenerDisposer;
  let mutationQueue = Promise.resolve();

  if (domain) {
    try {
      const table = domain.table('hidden');
      for (const [workspaceId, value] of table.entries()) {
        if (!isValidWorkspaceId(workspaceId) || !isHiddenRecord(value)) {
          log?.warn?.(`dsh-hidden-workspaces: ignoring invalid stored record "${String(workspaceId)}"`);
          continue;
        }
        entries.set(workspaceId, value.hiddenAt);
      }
      storageReady = true;
    } catch (error) {
      log?.warn?.(`dsh-hidden-workspaces: cannot read hidden workspace storage: ${error?.message ?? error}`);
    }
  }

  function snapshot() {
    return {
      epoch,
      revision,
      entries: sortEntries(entries),
    };
  }

  function assertStorage() {
    if (!storageReady) fail(503, 'storage-unavailable', 'hidden workspace storage is unavailable');
  }

  function writeSse(res, payload) {
    try {
      if (res.writableEnded || res.destroyed) return false;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
      return true;
    } catch {
      return false;
    }
  }

  function endClient(res) {
    try {
      if (!res.writableEnded) res.end();
    } catch {
      // The connection may already be gone.
    }
  }

  function removeClient(res) {
    clients.delete(res);
    if (clients.size === 0 && heartbeatTimer !== undefined) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
  }

  function startHeartbeat() {
    if (heartbeatTimer !== undefined) return;
    heartbeatTimer = setInterval(() => {
      if (disposed) return;
      for (const client of [...clients]) {
        try {
          if (client.writableEnded || client.destroyed) {
            removeClient(client);
            continue;
          }
          client.write(': ping\n\n');
        } catch {
          removeClient(client);
          endClient(client);
        }
      }
    }, heartbeatMs);
    heartbeatTimer.unref?.();
  }

  function broadcast() {
    if (disposed) return;
    const next = snapshot();
    for (const client of [...clients]) {
      if (!writeSse(client, next)) {
        removeClient(client);
        endClient(client);
      }
    }
  }

  function enqueue(task) {
    const next = mutationQueue.then(task, task);
    mutationQueue = next.catch(() => {});
    return next;
  }

  async function hide(workspaceId) {
    if (!isValidWorkspaceId(workspaceId)) fail(400, 'invalid-body', 'workspaceId must be a non-empty string');
    return await enqueue(async () => {
      if (disposed) fail(503, 'storage-unavailable', 'hidden workspace storage is unavailable');
      assertStorage();
      if (entries.has(workspaceId)) return snapshot();
      let workspace;
      try {
        workspace = registry?.get?.(workspaceId);
      } catch (error) {
        log?.warn?.(`dsh-hidden-workspaces: workspace lookup failed: ${error?.message ?? error}`);
      }
      if (!workspace) fail(404, 'workspace-not-found', `workspace "${workspaceId}" was not found`);
      const record = { hiddenAt: now() };
      await domain.table('hidden').put(workspaceId, record);
      entries.set(workspaceId, record.hiddenAt);
      revision += 1;
      broadcast();
      return snapshot();
    });
  }

  async function remove(workspaceIds) {
    if (!Array.isArray(workspaceIds) || workspaceIds.length > MAX_REMOVE_IDS) {
      fail(400, 'invalid-body', `workspaceIds must be an array of at most ${MAX_REMOVE_IDS} ids`);
    }
    if (!workspaceIds.every(isValidWorkspaceId)) {
      fail(400, 'invalid-body', 'workspaceIds must contain non-empty strings only');
    }
    const unique = [...new Set(workspaceIds)];
    return await enqueue(async () => {
      if (disposed) fail(503, 'storage-unavailable', 'hidden workspace storage is unavailable');
      assertStorage();
      const keys = unique.filter((id) => entries.has(id));
      if (keys.length === 0) return snapshot();
      const table = domain.table('hidden');
      if (typeof table.deleteMany === 'function') {
        await table.deleteMany(keys);
      } else {
        for (const key of keys) await table.delete(key);
      }
      for (const key of keys) entries.delete(key);
      revision += 1;
      broadcast();
      return snapshot();
    });
  }

  async function status(workspaceIds) {
    const statuses = {};
    for (const workspaceId of workspaceIds) {
      let workspace;
      try {
        workspace = registry?.get?.(workspaceId);
      } catch {
        workspace = undefined;
      }
      if (!workspace) {
        statuses[workspaceId] = { exists: false, status: 'missing' };
        continue;
      }
      let state = 'unknown';
      try {
        const result = await workspace.status?.();
        if (result === 'ok' || result === 'missing-dir') state = result;
      } catch {
        state = 'unknown';
      }
      statuses[workspaceId] = { exists: true, status: state };
    }
    return { statuses };
  }

  function handleState(req, res) {
    requireMethod(req, 'GET');
    assertStorage();
    sendOk(res, snapshot());
  }

  async function handleStatus(req, res) {
    requireMethod(req, 'GET');
    assertStorage();
    const url = new URL(req.url ?? '', 'http://localhost');
    const raw = url.searchParams.get('ids') ?? '';
    const ids = [...new Set(raw.split(',').map((id) => id.trim()).filter(Boolean))];
    if (ids.length > MAX_STATUS_IDS) {
      fail(400, 'invalid-body', `at most ${MAX_STATUS_IDS} ids may be checked at once`);
    }
    if (!ids.every(isValidWorkspaceId)) {
      fail(400, 'invalid-body', 'ids must contain non-empty strings only');
    }
    sendOk(res, await status(ids));
  }

  function handleEvents(req, res) {
    requireMethod(req, 'GET');
    assertStorage();
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders?.();
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      removeClient(res);
      endClient(res);
    };
    req.on?.('close', cleanup);
    req.on?.('aborted', cleanup);
    res.on?.('close', cleanup);
    res.on?.('error', cleanup);
    res.write('retry: 2000\n\n');
    clients.add(res);
    startHeartbeat();
    if (!writeSse(res, snapshot())) {
      cleanup();
    }
  }

  async function handleCss(req, res) {
    requireMethod(req, 'GET');
    let css;
    try {
      css = await readFile(cssPath, 'utf8');
    } catch (error) {
      log?.warn?.(`dsh-hidden-workspaces: cannot read client.css: ${error?.message ?? error}`);
      fail(500, 'internal', 'stylesheet is unavailable');
    }
    res.writeHead(200, {
      'content-type': 'text/css; charset=utf-8',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    res.end(css);
  }

  async function handleHide(req, res) {
    requireMethod(req, 'POST');
    const body = await readJsonBody(req);
    if (!isValidWorkspaceId(body.workspaceId)) {
      fail(400, 'invalid-body', 'workspaceId must be a non-empty string');
    }
    sendOk(res, await hide(body.workspaceId));
  }

  async function handleRemove(req, res) {
    requireMethod(req, 'POST');
    const body = await readJsonBody(req);
    sendOk(res, await remove(body.workspaceIds));
  }

  function guard(handler) {
    return async (req, res, peer) => {
      try {
        if (peer?.principal?.kind !== 'owner') {
          fail(403, 'forbidden', 'owner access is required');
        }
        if (req.method !== 'GET' && req.headers?.[PLUGIN_HEADER] !== PLUGIN_HEADER_VALUE) {
          fail(403, 'forbidden', `missing ${PLUGIN_HEADER} header`);
        }
        await handler(req, res, peer);
      } catch (error) {
        if (res.headersSent || res.writableEnded) {
          endClient(res);
          return;
        }
        if (error instanceof HttpError) {
          sendError(res, error.status, error.code, error.message, error.headers);
          return;
        }
        log?.warn?.(`dsh-hidden-workspaces: request failed: ${error?.stack ?? error}`);
        sendError(res, 500, 'internal', 'internal error');
      }
    };
  }

  const routes = [
    {
      kind: 'exact',
      path: `${ROUTE_PREFIX}/state`,
      auth: 'required',
      handler: guard(handleState),
    },
    {
      kind: 'exact',
      path: `${ROUTE_PREFIX}/status`,
      auth: 'required',
      handler: guard(handleStatus),
    },
    {
      kind: 'exact',
      path: `${ROUTE_PREFIX}/events`,
      auth: 'required',
      handler: guard(handleEvents),
    },
    {
      kind: 'exact',
      path: `${ROUTE_PREFIX}/client.css`,
      auth: 'required',
      handler: guard(handleCss),
    },
    {
      kind: 'exact',
      path: `${ROUTE_PREFIX}/hide`,
      auth: 'required',
      handler: guard(handleHide),
    },
    {
      kind: 'exact',
      path: `${ROUTE_PREFIX}/remove`,
      auth: 'required',
      handler: guard(handleRemove),
    },
  ];

  function install() {
    if (disposed) throw new Error('dsh-hidden-workspaces: host is disposed');
    if (!webServer || typeof webServer.register !== 'function') {
      throw new Error('dsh-hidden-workspaces: webServer.register is unavailable');
    }
    try {
      for (const route of routes) {
        const dispose = webServer.register(route);
        if (typeof dispose === 'function') routeDisposers.push(dispose);
      }
      if (typeof ctx?.on === 'function') {
        const dispose = ctx.on('webserver/index-inject', (table, peer) => {
          if (disposed || !storageReady) return;
          if (peer?.principal?.kind !== 'owner') return;
          if (!Array.isArray(table)) return;
          table.push({ kind: 'global', name: GLOBAL_NAME, value: snapshot() });
        });
        if (typeof dispose === 'function') indexListenerDisposer = dispose;
      }
    } catch (error) {
      disposeRoutesAndListener();
      throw error;
    }
  }

  function disposeRoutesAndListener() {
    for (const dispose of routeDisposers.splice(0)) {
      try {
        dispose();
      } catch {
        // Best effort: continue releasing the remaining routes.
      }
    }
    if (indexListenerDisposer !== undefined) {
      try {
        indexListenerDisposer();
      } catch {
        // Best effort.
      }
      indexListenerDisposer = undefined;
    }
  }

  function disposeSse() {
    if (heartbeatTimer !== undefined) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
    for (const client of [...clients]) {
      removeClient(client);
      endClient(client);
    }
  }

  async function dispose() {
    if (disposed) return;
    disposed = true;
    disposeRoutesAndListener();
    disposeSse();
    try {
      await mutationQueue;
    } catch {
      // A rejected mutation must not keep routes or the storage handle alive.
    }
    if (domain) {
      const closing = domain;
      domain = null;
      try {
        await closing.close?.();
      } catch (error) {
        log?.warn?.(`dsh-hidden-workspaces: failed to close storage: ${error?.message ?? error}`);
      }
    }
  }

  return {
    routes,
    install,
    dispose,
    hide,
    remove,
    status,
    stateSnapshot: snapshot,
  };
}

/**
 * Cordis Host entry point. The loader waits for the injected services, then
 * calls this once per plugin activation. A fresh epoch is generated for every
 * activation so Clients can discard stale snapshots after a reload.
 */
export async function apply(ctx) {
  let domain = null;
  try {
    domain = await ctx.storageDomain.open(hiddenDomainSpec);
  } catch (error) {
    console.warn(`dsh-hidden-workspaces: storage unavailable: ${error?.message ?? error}`);
  }
  const host = createHiddenWorkspacesHost({ ctx, domain });
  try {
    host.install();
  } catch (error) {
    await host.dispose();
    throw error;
  }
  ctx.effect(() => () => host.dispose(), 'hidden-workspaces: routes, SSE, storage');
}
