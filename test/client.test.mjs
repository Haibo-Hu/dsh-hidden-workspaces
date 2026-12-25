import test from 'node:test';
import assert from 'node:assert/strict';

const API_PREFIX = '/api/dsh-hidden-workspaces';
const GLOBAL_NAME = '__DSH_HIDDEN_WORKSPACES__';

let registration;
globalThis.window = {
  __ModuleLoader__: {
    load(value) {
      registration = value;
    },
  },
  [GLOBAL_NAME]: undefined,
};
await import('../client.js?client-test=1');

const ReactStub = {
  createElement() { return null; },
  useCallback(fn) { return fn; },
  useEffect() {},
  useMemo(fn) { return fn(); },
  useRef(value) { return { current: value }; },
  useState(initial) { return [initial, () => {}]; },
  useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot(); },
};
const client = registration.factory((name) => {
  if (name === 'react') return ReactStub;
  throw new Error(`unexpected require: ${name}`);
});

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return payload; },
  };
}

function createWorkspaceModel(items) {
  let snapshot = {
    items: items.map((item) => ({ ...item, sessionIds: [...item.sessionIds] })),
    archivedSessionIds: ['session-archived'],
    pinnedSessionIds: ['session-pinned'],
    state: 'idle',
    phase: 'ready',
    error: null,
  };
  const listeners = new Set();
  let dirty = false;
  let overrideSnapshot;
  const invalidations = [];
  return {
    getSnapshot() {
      if (overrideSnapshot !== undefined) return overrideSnapshot;
      if (dirty) {
        dirty = false;
        snapshot = { ...snapshot, items: [...snapshot.items] };
      }
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    invalidate() {
      invalidations.push(true);
      dirty = true;
      queueMicrotask(() => {
        for (const listener of [...listeners]) listener();
      });
    },
    listeners,
    invalidations,
    setItems(nextItems) {
      snapshot = { ...snapshot, items: nextItems.map((item) => ({ ...item, sessionIds: [...item.sessionIds] })) };
      dirty = false;
      for (const listener of [...listeners]) listener();
    },
    rawItems() {
      return snapshot.items;
    },
    setRawSnapshot(value) {
      overrideSnapshot = value;
    },
  };
}

function sessionRow(id, options = {}) {
  return {
    id,
    displayTitle: options.displayTitle ?? id,
    running: options.running === true,
    retainedBy: options.mainView ? { mainView: options.mainView } : {},
    blank: false,
    updatedAt: options.updatedAt ?? 100,
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  };
}

function sessionState(rows) {
  return {
    ids: rows.map((row) => row.id),
    byId: Object.fromEntries(rows.map((row) => [row.id, row])),
    phase: 'ready',
    projectionsBySession: {},
  };
}

function createSessionStore(initial) {
  let snapshot = initial;
  const listeners = new Set();
  const setCalls = [];
  let overrideSnapshot;
  return {
    getSnapshot() { return overrideSnapshot !== undefined ? overrideSnapshot : snapshot; },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(next) {
      setCalls.push(next);
      if (Object.is(snapshot, next)) return;
      snapshot = next;
      for (const listener of [...listeners]) listener();
    },
    listeners,
    setCalls,
    setRawSnapshot(value) {
      overrideSnapshot = value;
    },
    patchRow(id, patch) {
      const current = snapshot.byId[id];
      const nextById = { ...snapshot.byId, [id]: { ...current, ...patch } };
      this.set({ ...snapshot, byId: nextById });
    },
  };
}

class FakeEventSource {
  static instances = [];
  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.closed = false;
    FakeEventSource.instances.push(this);
  }
  close() { this.closed = true; }
  emitOpen() { this.onopen?.(); }
  emitMessage(data) { this.onmessage?.({ data: JSON.stringify(data) }); }
  emitError() { this.onerror?.(); }
}

function createFakeCtx({ rawWorkspaces, rawSessions, originalSearch }) {
  const effectDisposers = [];
  const registrations = [];
  const contributions = new Map();
  const notifications = [];
  const localeRegistrations = [];
  const localeListeners = new Set();
  const localeSnapshot = { active: 'zh' };
  const ctx = {
    locale: {
      register(ns, dicts) {
        localeRegistrations.push({ ns, dicts });
        return () => {};
      },
      bind(ns) {
        return (key, params) => {
          const dict = localeRegistrations.find((item) => item.ns === ns)?.dicts.zh ?? {};
          const template = dict[key] ?? key;
          return String(template).replace(/\{(\w+)\}/g, (_, name) => (
            params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : `{${name}}`
          ));
        };
      },
      subscribe(listener) {
        localeListeners.add(listener);
        return () => { localeListeners.delete(listener); };
      },
      getSnapshot() { return localeSnapshot; },
    },
    slots: {
      inject(_key, callback) {
        callback();
        return () => {};
      },
      register(options, component) {
        registrations.push({ options, component });
        return () => {};
      },
    },
    contextMenus: {
      register(contribution) {
        contributions.set(contribution.id, contribution);
        return () => { contributions.delete(contribution.id); };
      },
      notify(text, success, action) {
        notifications.push({ text, success, action });
      },
    },
    workspaces: { list: rawWorkspaces },
    sessions: { list: rawSessions, search: originalSearch, refresh: async () => {} },
    uiSession: {
      sessionStatus: {
        getSnapshot: () => new Map(),
        subscribe: () => () => {},
      },
    },
    effect(callback, label) {
      const disposer = callback();
      if (typeof disposer === 'function') effectDisposers.push({ label, disposer });
      return disposer;
    },
  };
  return { ctx, effectDisposers, registrations, contributions, notifications, localeRegistrations };
}

function createHarness(options = {}) {
  const workspaces = options.workspaces ?? [
    {
      workspaceId: 'ws-a',
      path: 'C:\\work\\a',
      title: 'Workspace A',
      sessionIds: ['session-a1', 'session-a2'],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      workspaceId: 'ws-b',
      path: 'C:\\work\\b',
      title: 'Workspace B',
      sessionIds: ['session-b1'],
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    },
  ];
  const sessions = options.sessions ?? sessionState([
    sessionRow('session-a1'),
    sessionRow('session-a2'),
    sessionRow('session-b1'),
  ]);
  const rawWorkspaces = createWorkspaceModel(workspaces);
  const rawSessions = createSessionStore(sessions);
  const searchCalls = [];
  const originalSearch = options.omitSearch
    ? undefined
    : async (query, signal) => {
      searchCalls.push({ query, signal });
      return options.searchResult ?? {
        ok: true,
        value: {
          items: [
            { sessionId: 'session-a1', snippet: 'hidden a1' },
            { sessionId: 'session-a2', snippet: 'hidden a2' },
            { sessionId: 'session-b1', snippet: 'visible b1' },
          ],
          hasMore: true,
        },
      };
    };
  const originalWorkspaceGet = rawWorkspaces.getSnapshot;
  const originalWorkspaceSubscribe = rawWorkspaces.subscribe;
  const originalSessionGet = rawSessions.getSnapshot;
  const originalSessionSubscribe = rawSessions.subscribe;
  const fakeCtx = createFakeCtx({ rawWorkspaces, rawSessions, originalSearch });
  const server = options.server ?? createFakeServer(options.initialState ?? {
    epoch: 'epoch-1',
    revision: 0,
    entries: [],
  });
  const originalFetch = globalThis.fetch;
  const originalEventSource = globalThis.EventSource;
  FakeEventSource.instances = [];
  globalThis.fetch = server.fetch;
  globalThis.EventSource = options.disableEventSource ? undefined : FakeEventSource;
  globalThis.window[GLOBAL_NAME] = options.injected;
  client.apply(fakeCtx.ctx);
  return {
    ...fakeCtx,
    rawWorkspaces,
    rawSessions,
    originalSearch,
    originalWorkspaceGet,
    originalWorkspaceSubscribe,
    originalSessionGet,
    originalSessionSubscribe,
    rawWorkspaceSnapshot() { return originalWorkspaceGet.call(rawWorkspaces); },
    rawSessionSnapshot() { return originalSessionGet.call(rawSessions); },
    searchCalls,
    server,
    eventSource: () => FakeEventSource.instances.at(-1),
    restoreGlobals() {
      globalThis.fetch = originalFetch;
      globalThis.EventSource = originalEventSource;
    },
    disposeMain() {
      const entry = fakeCtx.effectDisposers.find((item) => item.label === 'hidden-workspaces: client lifetime');
      assert.ok(entry, 'main lifetime effect must be registered');
      entry.disposer();
    },
  };
}

function createFakeServer(initialState) {
  let state = structuredClone(initialState);
  const requests = [];
  let nextRevision = state.revision;
  let failNext = null;
  return {
    requests,
    getState: () => state,
    failNext(error) { failNext = error; },
    setState(next) { state = structuredClone(next); },
    async fetch(url, options = {}) {
      const path = String(url).slice(API_PREFIX.length);
      const method = options.method ?? 'GET';
      const request = {
        path,
        method,
        headers: options.headers,
        body: typeof options.body === 'string' ? JSON.parse(options.body) : undefined,
        signal: options.signal,
      };
      requests.push(request);
      if (failNext) {
        const error = failNext;
        failNext = null;
        throw error;
      }
      if (path === '/state' && method === 'GET') {
        return jsonResponse({ ok: true, data: state });
      }
      if (path === '/hide' && method === 'POST') {
        const workspaceId = request.body.workspaceId;
        if (!state.entries.some((entry) => entry.workspaceId === workspaceId)) {
          nextRevision = Math.max(nextRevision + 1, state.revision + 1);
          state = {
            ...state,
            revision: nextRevision,
            entries: [...state.entries, { workspaceId, hiddenAt: 5000 + nextRevision }],
          };
        }
        return jsonResponse({ ok: true, data: state });
      }
      if (path === '/remove' && method === 'POST') {
        const ids = new Set(request.body.workspaceIds);
        if (state.entries.some((entry) => ids.has(entry.workspaceId))) {
          nextRevision = Math.max(nextRevision + 1, state.revision + 1);
          state = {
            ...state,
            revision: nextRevision,
            entries: state.entries.filter((entry) => !ids.has(entry.workspaceId)),
          };
        }
        return jsonResponse({ ok: true, data: state });
      }
      return jsonResponse({ ok: false, error: { code: 'not-found', message: 'not found' } }, 404);
    },
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('injected state filters workspace and sessions immediately, without mutating raw snapshots', async () => {
  const harness = createHarness({
    injected: {
      epoch: 'epoch-injected',
      revision: 7,
      entries: [{ workspaceId: 'ws-a', hiddenAt: 500 }],
    },
  });
  const rawWorkspaceSnapshot = harness.rawWorkspaceSnapshot();
  const rawSessionSnapshot = harness.rawSessionSnapshot();
  assert.equal(harness.rawWorkspaceSnapshot(), rawWorkspaceSnapshot);
  assert.equal(harness.rawSessionSnapshot(), rawSessionSnapshot);

  // Wrapped views read from the same underlying raw data.
  const workspaceModel = harness.ctx.workspaces.list;
  const sessionModel = harness.ctx.sessions.list;
  const filteredWorkspaces = workspaceModel.getSnapshot();
  const filteredSessions = sessionModel.getSnapshot();

  assert.deepEqual(filteredWorkspaces.items.map((item) => item.workspaceId), ['ws-b']);
  assert.deepEqual(filteredWorkspaces.archivedSessionIds, ['session-archived']);
  assert.deepEqual(filteredWorkspaces.pinnedSessionIds, ['session-pinned']);
  assert.deepEqual(rawWorkspaceSnapshot.items.map((item) => item.workspaceId), ['ws-a', 'ws-b']);

  assert.deepEqual(filteredSessions.ids, ['session-b1']);
  assert.deepEqual(Object.keys(filteredSessions.byId), ['session-b1']);
  assert.deepEqual(rawSessionSnapshot.ids, ['session-a1', 'session-a2', 'session-b1']);
  assert.deepEqual(Object.keys(rawSessionSnapshot.byId), ['session-a1', 'session-a2', 'session-b1']);

  // Stable identity while nothing changes; no hit returns the raw snapshot.
  assert.equal(workspaceModel.getSnapshot(), filteredWorkspaces);
  assert.equal(sessionModel.getSnapshot(), filteredSessions);

  // Content search removes hidden sessions but preserves other result fields.
  const searchResult = await harness.ctx.sessions.search('anything', new AbortController().signal);
  assert.equal(searchResult.ok, true);
  assert.deepEqual(searchResult.value.items.map((item) => item.sessionId), ['session-b1']);
  assert.equal(searchResult.value.hasMore, true);

  // EventSource was opened against the same-origin API route.
  assert.equal(harness.eventSource().url, `${API_PREFIX}/events`);
  assert.equal(harness.eventSource().options.withCredentials, true);
  assert.equal(harness.localeRegistrations.length, 1);
  assert.equal(harness.registrations.length, 3);
  const section = harness.registrations.find((item) => item.options.name === 'settings.section');
  assert.equal(section.options.id, 'hidden-workspaces');
  assert.equal(section.options.order, 26);
  assert.equal(section.options.label(), '隐藏工作区');
  assert.ok(harness.registrations.some((item) => item.options.name === 'settings.section.icon'
    && item.options.id === 'hidden-workspaces'));
  assert.ok(harness.registrations.some((item) => item.options.name === 'contextMenu.icon'
    && item.options.key === 'hidden-workspaces.hide'));

  harness.disposeMain();
  harness.restoreGlobals();
});

test('main session exception keeps only the retained main row in byId, never in ids or search', async () => {
  const harness = createHarness({
    injected: {
      epoch: 'epoch-main',
      revision: 1,
      entries: [{ workspaceId: 'ws-a', hiddenAt: 500 }],
    },
    sessions: sessionState([
      sessionRow('session-a1', { mainView: 1 }),
      sessionRow('session-a2'),
      sessionRow('session-b1'),
    ]),
  });
  const workspaceModel = harness.ctx.workspaces.list;
  const sessionModel = harness.ctx.sessions.list;
  let sessions = sessionModel.getSnapshot();
  assert.deepEqual(sessions.ids, ['session-b1']);
  assert.deepEqual(Object.keys(sessions.byId).sort(), ['session-a1', 'session-b1']);
  assert.equal(sessions.byId['session-a1'].retainedBy.mainView, 1);
  assert.deepEqual(workspaceModel.getSnapshot().items.map((item) => item.workspaceId), ['ws-b']);

  const searchResult = await harness.ctx.sessions.search('a1', new AbortController().signal);
  assert.deepEqual(searchResult.value.items.map((item) => item.sessionId), ['session-b1']);

  // Leaving the main view removes the retained row as well.
  harness.rawSessions.patchRow('session-a1', { retainedBy: {} });
  sessions = sessionModel.getSnapshot();
  assert.deepEqual(sessions.ids, ['session-b1']);
  assert.deepEqual(Object.keys(sessions.byId), ['session-b1']);

  // Re-entering from a notification/approval restores only the main row again.
  harness.rawSessions.patchRow('session-a1', { retainedBy: { mainView: 1 } });
  sessions = sessionModel.getSnapshot();
  assert.deepEqual(sessions.ids, ['session-b1']);
  assert.deepEqual(Object.keys(sessions.byId).sort(), ['session-a1', 'session-b1']);

  harness.disposeMain();
  harness.restoreGlobals();
});

test('hiding via the menu wakes workspaces and sessions with raw shallow-clone set(), without loops', async () => {
  const harness = createHarness({
    injected: { epoch: 'epoch-1', revision: 0, entries: [] },
  });
  const workspaceModel = harness.ctx.workspaces.list;
  const sessionModel = harness.ctx.sessions.list;
  let workspaceNotifications = 0;
  let sessionNotifications = 0;
  workspaceModel.subscribe(() => { workspaceNotifications += 1; });
  sessionModel.subscribe(() => { sessionNotifications += 1; });

  const contribution = harness.contributions.get('hidden-workspaces.hide');
  assert.ok(contribution);
  assert.equal(contribution.target, 'workspace');
  assert.equal(contribution.order, 260);
  const actions = contribution.resolve({ workspaceId: 'ws-a', path: 'C:\\work\\a', displayTitle: 'Workspace A' }, new AbortController().signal);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].icon.key, 'hidden-workspaces.hide');
  assert.equal(actions[0].separatorBefore, true);
  assert.equal(actions[0].label, '隐藏工作区');
  assert.equal(actions[0].failureLabel, '隐藏失败，请重试');

  const rawSessionsBeforeHide = harness.rawSessionSnapshot();
  await actions[0].run();
  await tick();

  const hideRequest = harness.server.requests.find((request) => request.path === '/hide');
  assert.equal(hideRequest.method, 'POST');
  assert.equal(hideRequest.headers['x-dsh-plugin'], 'dsh-hidden-workspaces');
  assert.equal(hideRequest.headers['content-type'], 'application/json');
  assert.deepEqual(hideRequest.body, { workspaceId: 'ws-a' });

  assert.deepEqual(workspaceModel.getSnapshot().items.map((item) => item.workspaceId), ['ws-b']);
  assert.deepEqual(sessionModel.getSnapshot().ids, ['session-b1']);
  assert.deepEqual(harness.rawWorkspaces.rawItems().map((item) => item.workspaceId), ['ws-a', 'ws-b']);
  assert.equal(harness.rawWorkspaces.invalidations.length, 1);
  assert.ok(workspaceNotifications >= 1);
  assert.ok(sessionNotifications >= 1);

  // set() receives the RAW shallow clone, not a filtered snapshot.
  assert.ok(harness.rawSessions.setCalls.length >= 1);
  const wakeArg = harness.rawSessions.setCalls[0];
  assert.deepEqual(wakeArg.ids, ['session-a1', 'session-a2', 'session-b1']);
  assert.deepEqual(Object.keys(wakeArg.byId).sort(), ['session-a1', 'session-a2', 'session-b1']);
  assert.notEqual(wakeArg, rawSessionsBeforeHide);

  // No feedback loop: additional reads and ticks do not keep calling set().
  const setCountAfterHide = harness.rawSessions.setCalls.length;
  const invalidateCountAfterHide = harness.rawWorkspaces.invalidations.length;
  workspaceModel.getSnapshot();
  sessionModel.getSnapshot();
  await tick();
  assert.equal(harness.rawSessions.setCalls.length, setCountAfterHide);
  assert.equal(harness.rawWorkspaces.invalidations.length, invalidateCountAfterHide);

  // The menu declines while the workspace is hidden.
  assert.deepEqual(
    contribution.resolve({ workspaceId: 'ws-a', path: 'C:\\work\\a', displayTitle: 'Workspace A' }, new AbortController().signal),
    [],
  );

  // Toast carries an undo action; running it restores the original views.
  const notice = harness.notifications.find((item) => item.text.includes('Workspace A'));
  assert.ok(notice);
  assert.equal(notice.success, true);
  assert.ok(notice.action);
  assert.equal(notice.action.label, '撤销');
  await notice.action.run();
  await tick();
  assert.deepEqual(workspaceModel.getSnapshot().items.map((item) => item.workspaceId), ['ws-a', 'ws-b']);
  assert.deepEqual(sessionModel.getSnapshot().ids, ['session-a1', 'session-a2', 'session-b1']);
  const removeRequest = harness.server.requests.find((request) => request.path === '/remove');
  assert.deepEqual(removeRequest.body, { workspaceIds: ['ws-a'] });

  harness.disposeMain();
  harness.restoreGlobals();
});

test('SSE snapshots drive hide/restore and ignore stale revisions and malformed payloads', async () => {
  const harness = createHarness();
  await tick();
  const workspaceModel = harness.ctx.workspaces.list;
  const sessionModel = harness.ctx.sessions.list;
  const eventSource = harness.eventSource();
  assert.ok(eventSource);

  eventSource.emitOpen();
  eventSource.emitMessage({
    epoch: 'epoch-1',
    revision: 1,
    entries: [{ workspaceId: 'ws-a', hiddenAt: 1000 }],
  });
  assert.deepEqual(workspaceModel.getSnapshot().items.map((item) => item.workspaceId), ['ws-b']);
  assert.deepEqual(sessionModel.getSnapshot().ids, ['session-b1']);

  const setCount = harness.rawSessions.setCalls.length;
  // Stale revision and malformed payloads are ignored.
  eventSource.emitMessage({ epoch: 'epoch-1', revision: 1, entries: [] });
  eventSource.emitMessage({ epoch: 'epoch-1', revision: 2, entries: [{ workspaceId: 'ws-a' }] });
  eventSource.onmessage({ data: '{bad json' });
  assert.deepEqual(workspaceModel.getSnapshot().items.map((item) => item.workspaceId), ['ws-b']);
  assert.equal(harness.rawSessions.setCalls.length, setCount);

  // A newer revision restores visibility.
  eventSource.emitMessage({ epoch: 'epoch-1', revision: 2, entries: [] });
  assert.deepEqual(workspaceModel.getSnapshot().items.map((item) => item.workspaceId), ['ws-a', 'ws-b']);
  assert.deepEqual(sessionModel.getSnapshot().ids, ['session-a1', 'session-a2', 'session-b1']);

  // A Host restart changes epoch, so its lower revision is accepted.
  eventSource.emitMessage({
    epoch: 'epoch-restarted',
    revision: 0,
    entries: [{ workspaceId: 'ws-b', hiddenAt: 900 }],
  });
  assert.deepEqual(workspaceModel.getSnapshot().items.map((item) => item.workspaceId), ['ws-a']);
  assert.deepEqual(sessionModel.getSnapshot().ids, ['session-a1', 'session-a2']);

  eventSource.emitError();
  assert.equal(eventSource.closed, false);

  harness.disposeMain();
  assert.equal(eventSource.closed, true);
  harness.restoreGlobals();
});

test('dispose restores exact raw methods, search and view visibility for all subscribers', async () => {
  const harness = createHarness({
    injected: {
      epoch: 'epoch-dispose',
      revision: 1,
      entries: [{ workspaceId: 'ws-a', hiddenAt: 500 }],
    },
  });
  const workspaceModel = harness.ctx.workspaces.list;
  const sessionModel = harness.ctx.sessions.list;
  const rawWorkspaceGet = harness.originalWorkspaceGet;
  const rawWorkspaceSubscribe = harness.originalWorkspaceSubscribe;
  const rawSessionGet = harness.originalSessionGet;
  const rawSessionSubscribe = harness.originalSessionSubscribe;
  let workspaceNotifications = 0;
  let sessionNotifications = 0;
  const unsubWorkspace = workspaceModel.subscribe(() => { workspaceNotifications += 1; });
  const unsubSession = sessionModel.subscribe(() => { sessionNotifications += 1; });
  const notificationsBefore = { workspaceNotifications, sessionNotifications };

  assert.deepEqual(workspaceModel.getSnapshot().items.map((item) => item.workspaceId), ['ws-b']);
  assert.deepEqual(sessionModel.getSnapshot().ids, ['session-b1']);

  harness.disposeMain();
  await tick();
  assert.equal(harness.rawWorkspaces.getSnapshot, rawWorkspaceGet);
  assert.equal(harness.rawWorkspaces.subscribe, rawWorkspaceSubscribe);
  assert.equal(harness.rawSessions.getSnapshot, rawSessionGet);
  assert.equal(harness.rawSessions.subscribe, rawSessionSubscribe);
  assert.equal(harness.ctx.sessions.search, harness.originalSearch);
  assert.deepEqual(workspaceModel.getSnapshot().items.map((item) => item.workspaceId), ['ws-a', 'ws-b']);
  assert.deepEqual(sessionModel.getSnapshot().ids, ['session-a1', 'session-a2', 'session-b1']);
  assert.ok(workspaceNotifications > notificationsBefore.workspaceNotifications);
  assert.ok(sessionNotifications > notificationsBefore.sessionNotifications);

  const searchResult = await harness.ctx.sessions.search('a1', new AbortController().signal);
  assert.deepEqual(searchResult.value.items.map((item) => item.sessionId), ['session-a1', 'session-a2', 'session-b1']);
  unsubWorkspace();
  unsubSession();
  harness.restoreGlobals();
});

test('shape mismatch and missing search fail open without breaking the visible list', async () => {
  const harness = createHarness({
    injected: {
      epoch: 'epoch-shape',
      revision: 1,
      entries: [{ workspaceId: 'ws-a', hiddenAt: 500 }],
    },
  });
  // Corrupt the underlying raw snapshots after install: wrappers must return them untouched.
  harness.rawWorkspaces.setRawSnapshot({ broken: true });
  harness.rawSessions.setRawSnapshot({ broken: true });
  assert.deepEqual(harness.ctx.workspaces.list.getSnapshot(), { broken: true });
  assert.deepEqual(harness.ctx.sessions.list.getSnapshot(), { broken: true });
  harness.rawWorkspaces.setRawSnapshot(undefined);
  harness.rawSessions.setRawSnapshot(undefined);
  harness.disposeMain();
  harness.restoreGlobals();

  const missingSearchHarness = createHarness({
    injected: {
      epoch: 'epoch-search',
      revision: 1,
      entries: [{ workspaceId: 'ws-a', hiddenAt: 500 }],
    },
    omitSearch: true,
  });
  assert.equal(missingSearchHarness.ctx.sessions.search, undefined);
  assert.deepEqual(missingSearchHarness.ctx.workspaces.list.getSnapshot().items.map((item) => item.workspaceId), ['ws-b']);
  assert.deepEqual(missingSearchHarness.ctx.sessions.list.getSnapshot().ids, ['session-b1']);
  missingSearchHarness.disposeMain();
  missingSearchHarness.restoreGlobals();
});

test('wake fallback uses listeners when invalidate/set are unavailable', async () => {
  const harness = createHarness({
    injected: { epoch: 'epoch-fallback', revision: 0, entries: [] },
  });
  const workspaceModel = harness.ctx.workspaces.list;
  const sessionModel = harness.ctx.sessions.list;
  delete harness.rawWorkspaces.invalidate;
  delete harness.rawSessions.set;
  harness.ctx.sessions.refresh = undefined;
  let workspaceNotifications = 0;
  let sessionNotifications = 0;
  workspaceModel.subscribe(() => { workspaceNotifications += 1; });
  sessionModel.subscribe(() => { sessionNotifications += 1; });

  const contribution = harness.contributions.get('hidden-workspaces.hide');
  const action = contribution.resolve({ workspaceId: 'ws-a', displayTitle: 'Workspace A' }, new AbortController().signal)[0];
  await action.run();
  await tick();
  assert.deepEqual(workspaceModel.getSnapshot().items.map((item) => item.workspaceId), ['ws-b']);
  assert.deepEqual(sessionModel.getSnapshot().ids, ['session-b1']);
  assert.ok(workspaceNotifications >= 1);
  assert.ok(sessionNotifications >= 1);

  harness.disposeMain();
  harness.restoreGlobals();
});
