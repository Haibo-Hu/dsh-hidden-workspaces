/**
 * Browser half of dsh-hidden-workspaces.
 *
 * The plugin never edits official workspace or session data. It wraps the
 * Client snapshot sources, projecting hidden workspaces and sessions out of
 * navigation while keeping the currently open main session available in
 * `byId` (but not in `ids`).
 */
window.__ModuleLoader__.load({
  id: 'dsh-hidden-workspaces',
  factory(require) {
    'use strict';
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React;

    const API_PREFIX = '/api/dsh-hidden-workspaces';
    const PLUGIN_HEADER = 'x-dsh-plugin';
    const PLUGIN_HEADER_VALUE = 'dsh-hidden-workspaces';
    const GLOBAL_NAME = '__DSH_HIDDEN_WORKSPACES__';
    const STYLESHEET_ID = 'dsh-hidden-workspaces-stylesheet';
    const POLL_INTERVAL_MS = 5000;
    const NS = 'hiddenWorkspaces';
    const EMPTY_WORKSPACES = Object.freeze({
      items: [],
      archivedSessionIds: [],
      pinnedSessionIds: [],
      state: 'idle',
      phase: 'ready',
      error: null,
    });
    const EMPTY_SESSIONS = Object.freeze({
      ids: [],
      byId: {},
      phase: 'ready',
      projectionsBySession: {},
    });

    const DICT_ZH = {
      nav: '隐藏工作区',
      title: '隐藏工作区',
      description: '隐藏只影响显示，不会归档、移动或删除会话。',
      countPill: '已隐藏 {count} 个',
      searchPlaceholder: '按标题、路径或 ID 搜索',
      searchLabel: '搜索隐藏工作区',
      selectAll: '全选当前列表',
      restoreSelected: '恢复选中 ({count})',
      deleteRecords: '删除隐藏记录 ({count})',
      restoreAll: '全部恢复',
      cleanupInvalid: '清理失效记录 ({count})',
      clearAll: '清空隐藏记录',
      restore: '恢复',
      restoreOne: '恢复工作区',
      emptyTitle: '没有隐藏的工作区',
      emptyDescription: '在侧栏工作区菜单里选择「隐藏工作区」，它会出现在这里。',
      noSearchResults: '没有匹配的隐藏工作区',
      loading: '正在加载隐藏工作区…',
      loadError: '无法读取隐藏工作区',
      retry: '重试',
      disconnected: '连接中断，正在重连；当前显示最后一次状态',
      notReady: '隐藏工作区状态尚未就绪，请稍后重试',
      hideWorkspace: '隐藏工作区',
      hideFailed: '隐藏失败，请重试',
      hiddenToast: '已隐藏工作区「{name}」',
      undo: '撤销',
      undoFailed: '撤销失败，请重试',
      restoreFailed: '恢复失败，请重试',
      deleteFailed: '删除隐藏记录失败，请重试',
      cleanupFailed: '清理失效记录失败，请重试',
      clearFailed: '清空隐藏记录失败，请重试',
      restoredToast: '已恢复 {count} 个工作区',
      restoredOneToast: '已恢复工作区',
      deletedToast: '已删除 {count} 条隐藏记录',
      cleanedInvalidToast: '已清理 {count} 条失效记录',
      clearedToast: '已清空隐藏记录',
      selectAtLeastOne: '请先选择至少一个工作区',
      deleteConfirmTitle: '删除隐藏记录？',
      deleteConfirmBody: '确定删除这 {count} 条隐藏记录吗？这只会让对应工作区重新显示，不会删除工作区、会话或文件。',
      deleteConfirmAction: '删除隐藏记录',
      cancel: '取消',
      cleanupConfirmTitle: '清理失效记录？',
      cleanupConfirmBody: '将清理 {count} 条失效的隐藏记录。工作区、会话或文件不会被删除；注册已不存在的工作区的会话可能已回到「未分组」。',
      cleanupConfirmAction: '清理失效记录',
      clearAllTitle: '清空全部隐藏记录？',
      clearAllBody: '这会移除本插件的全部 {count} 条隐藏记录，让对应工作区重新显示。不会删除工作区、会话、目录或日志；如果之后卸载插件，隐藏名单也不会保留。',
      clearAllAction: '清空隐藏记录',
      close: '关闭',
      missingWorkspace: '工作区已不存在',
      missingDir: '目录不存在',
      missingWorkspaceHint: '工作区注册已被移除，无法读取标题和路径。',
      missingDirHint: '工作区目录不存在，但工作区和会话仍被隐藏。',
      sessionCount: '{count} 个会话',
      hiddenAt: '隐藏于 {time}',
      lastActivity: '最后活动 {time}',
      runningCount: '运行中 {count}',
      pendingCount: '待处理 {count}',
      statusChecking: '正在检查…',
      statusUnknown: '状态未知',
      selectedCount: '已选 {count} 项',
      invalidBadge: '失效',
      attention: '有运行中或待处理的隐藏会话',
      deleteRecordsHint: '只移除隐藏记录，不删除工作区、会话或文件。',
      bulkActions: '批量操作',
      listLabel: '隐藏工作区列表',
      rowCheckbox: '选择 {title}',
      statusFailed: '无法检查失效记录；请重试后再清理。',
      statusCheckRetry: '重试检查',
      unknownWorkspace: '未知工作区',
      hiddenIdLabel: '工作区 ID：{id}',
      noStatusYet: '尚未检查目录状态',
      retryStatus: '重新检查',
    };

    const DICT_EN = {
      nav: 'Hidden workspaces',
      title: 'Hidden workspaces',
      description: 'Hiding only affects display. Sessions are not archived, moved, or deleted.',
      countPill: '{count} hidden',
      searchPlaceholder: 'Search by title, path, or ID',
      searchLabel: 'Search hidden workspaces',
      selectAll: 'Select all visible',
      restoreSelected: 'Restore selected ({count})',
      deleteRecords: 'Delete hidden records ({count})',
      restoreAll: 'Restore all',
      cleanupInvalid: 'Clean up invalid records ({count})',
      clearAll: 'Clear hidden records',
      restore: 'Restore',
      restoreOne: 'Restore workspace',
      emptyTitle: 'No hidden workspaces',
      emptyDescription: 'Choose "Hide workspace" from a workspace menu in the sidebar, and it will appear here.',
      noSearchResults: 'No hidden workspaces match your search.',
      loading: 'Loading hidden workspaces…',
      loadError: 'Could not load hidden workspaces',
      retry: 'Retry',
      disconnected: 'Connection lost. Reconnecting; showing the last known state.',
      notReady: 'Hidden workspace state is not ready yet. Please try again.',
      hideWorkspace: 'Hide workspace',
      hideFailed: 'Could not hide workspace. Please try again.',
      hiddenToast: 'Hidden workspace "{name}"',
      undo: 'Undo',
      undoFailed: 'Could not undo. Please try again.',
      restoreFailed: 'Could not restore. Please try again.',
      deleteFailed: 'Could not delete hidden records. Please try again.',
      cleanupFailed: 'Could not clean up invalid records. Please try again.',
      clearFailed: 'Could not clear hidden records. Please try again.',
      restoredToast: 'Restored {count} workspace(s)',
      restoredOneToast: 'Workspace restored',
      deletedToast: 'Deleted {count} hidden record(s)',
      cleanedInvalidToast: 'Cleaned up {count} invalid record(s)',
      clearedToast: 'Hidden records cleared',
      selectAtLeastOne: 'Select at least one workspace first.',
      deleteConfirmTitle: 'Delete hidden records?',
      deleteConfirmBody: 'Delete these {count} hidden record(s)? This only makes the workspaces visible again; it does not delete workspaces, sessions, or files.',
      deleteConfirmAction: 'Delete hidden records',
      cancel: 'Cancel',
      cleanupConfirmTitle: 'Clean up invalid records?',
      cleanupConfirmBody: 'This removes {count} invalid hidden record(s). Workspaces, sessions, and files are not deleted; sessions of a workspace whose registration is gone may already be back under Ungrouped.',
      cleanupConfirmAction: 'Clean up invalid records',
      clearAllTitle: 'Clear all hidden records?',
      clearAllBody: 'This removes all {count} hidden record(s) owned by this plugin and makes the workspaces visible again. It does not delete workspaces, sessions, directories, or logs. The hidden list will not be kept if you uninstall the plugin afterwards.',
      clearAllAction: 'Clear hidden records',
      close: 'Close',
      missingWorkspace: 'Workspace no longer exists',
      missingDir: 'Directory not found',
      missingWorkspaceHint: 'This workspace registration was removed, so its title and path are unavailable.',
      missingDirHint: 'The workspace directory is missing; the workspace and its sessions remain hidden.',
      sessionCount: '{count} session(s)',
      hiddenAt: 'Hidden {time}',
      lastActivity: 'Last active {time}',
      runningCount: '{count} running',
      pendingCount: '{count} pending',
      statusChecking: 'Checking…',
      statusUnknown: 'Status unknown',
      selectedCount: '{count} selected',
      invalidBadge: 'Invalid',
      attention: 'Hidden sessions are running or need attention',
      deleteRecordsHint: 'Removes hidden records only; workspaces, sessions, and files are untouched.',
      bulkActions: 'Bulk actions',
      listLabel: 'Hidden workspaces list',
      rowCheckbox: 'Select {title}',
      statusFailed: 'Could not check for invalid records. Retry before cleaning up.',
      statusCheckRetry: 'Retry check',
      unknownWorkspace: 'Unknown workspace',
      hiddenIdLabel: 'Workspace ID: {id}',
      noStatusYet: 'Directory status has not been checked yet.',
      retryStatus: 'Check again',
    };

    function isPlainObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    function parseStateSnapshot(value) {
      if (!isPlainObject(value)) return null;
      if (typeof value.epoch !== 'string' || value.epoch.length === 0) return null;
      if (!Number.isInteger(value.revision) || value.revision < 0) return null;
      if (!Array.isArray(value.entries)) return null;
      const seen = new Set();
      const entries = [];
      for (const item of value.entries) {
        if (!isPlainObject(item)) return null;
        if (typeof item.workspaceId !== 'string' || item.workspaceId.length === 0 || item.workspaceId.length > 512) return null;
        if (!Number.isInteger(item.hiddenAt) || item.hiddenAt < 0) return null;
        if (seen.has(item.workspaceId)) return null;
        seen.add(item.workspaceId);
        entries.push({ workspaceId: item.workspaceId, hiddenAt: item.hiddenAt });
      }
      entries.sort((left, right) => right.hiddenAt - left.hiddenAt
        || left.workspaceId.localeCompare(right.workspaceId));
      return { epoch: value.epoch, revision: value.revision, entries };
    }

    function setsEqual(left, right) {
      if (left.size !== right.size) return false;
      for (const value of left) if (!right.has(value)) return false;
      return true;
    }

    function createHiddenStore(initial) {
      let snapshot = initial;
      const listeners = new Set();
      return {
        getSnapshot() {
          return snapshot;
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        set(patch) {
          const next = { ...snapshot, ...patch };
          let changed = false;
          for (const key of Object.keys(next)) {
            if (!Object.is(snapshot[key], next[key])) {
              changed = true;
              break;
            }
          }
          if (!changed) return snapshot;
          snapshot = next;
          for (const listener of [...listeners]) {
            try {
              listener();
            } catch (error) {
              console.error('dsh-hidden-workspaces: hidden store listener failed', error);
            }
          }
          return snapshot;
        },
      };
    }

    function workspaceSnapshotValid(snapshot) {
      return isPlainObject(snapshot)
        && Array.isArray(snapshot.items)
        && snapshot.items.every((workspace) => isPlainObject(workspace)
          && typeof workspace.workspaceId === 'string'
          && Array.isArray(workspace.sessionIds));
    }

    function sessionSnapshotValid(snapshot) {
      return isPlainObject(snapshot)
        && Array.isArray(snapshot.ids)
        && isPlainObject(snapshot.byId);
    }

    function formatDateTime(timestamp, locale) {
      if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
      try {
        return new Intl.DateTimeFormat(locale || undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(timestamp));
      } catch {
        try {
          return new Date(timestamp).toLocaleString();
        } catch {
          return String(timestamp);
        }
      }
    }

    function deriveHiddenItems(entries, rawWorkspaces, rawSessions) {
      const workspaceMap = new Map();
      for (const workspace of rawWorkspaces?.items ?? []) {
        if (isPlainObject(workspace) && typeof workspace.workspaceId === 'string') {
          workspaceMap.set(workspace.workspaceId, workspace);
        }
      }
      const byId = rawSessions?.byId ?? {};
      return entries.map((entry) => {
        const workspace = workspaceMap.get(entry.workspaceId);
        const sessionIds = Array.isArray(workspace?.sessionIds) ? workspace.sessionIds : [];
        let lastActivity = 0;
        let running = 0;
        for (const sessionId of sessionIds) {
          const row = byId[sessionId];
          if (!isPlainObject(row)) continue;
          if (Number.isFinite(row.updatedAt) && row.updatedAt > lastActivity) lastActivity = row.updatedAt;
          if (row.running === true) running += 1;
        }
        return {
          workspaceId: entry.workspaceId,
          hiddenAt: entry.hiddenAt,
          workspace,
          title: typeof workspace?.title === 'string' && workspace.title !== '' ? workspace.title : entry.workspaceId,
          path: typeof workspace?.path === 'string' ? workspace.path : '',
          sessionCount: sessionIds.length,
          lastActivity: lastActivity > 0 ? lastActivity : null,
          running,
          missingWorkspace: workspace === undefined,
        };
      });
    }

    function HiddenWorkspacesGlyph(props) {
      const size = typeof props?.size === 'number' ? props.size : 18;
      const active = props?.active === true;
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', {
          d: 'M3.5 7.5A2.5 2.5 0 0 1 6 5h4.2l1.7 2H18a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 18 19H6a2.5 2.5 0 0 1-2.5-2.5v-9Z',
          fill: active ? 'currentColor' : 'none',
          fillOpacity: active ? 0.14 : 0,
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M8.2 13.2c1.2-1.7 2.5-2.5 3.8-2.5s2.6.8 3.8 2.5c-1.2 1.7-2.5 2.5-3.8 2.5s-2.6-.8-3.8-2.5Z',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinejoin: 'round',
        }),
        h('circle', { cx: 12, cy: 13.2, r: 1.15, fill: 'currentColor' }),
        h('path', {
          d: 'M8.4 17.1 15.6 10',
          stroke: 'currentColor',
          strokeWidth: 1.9,
          strokeLinecap: 'round',
        }),
      );
    }

    function SettingsPage(props) {
      const { ctx, host, t } = props;
      const hidden = useSyncExternalStore(host.subscribeHidden, host.getHidden);
      const rawWorkspaces = useSyncExternalStore(host.subscribeRawWorkspaces, host.getRawWorkspaces);
      const rawSessions = useSyncExternalStore(host.subscribeRawSessions, host.getRawSessions);
      const locale = useSyncExternalStore(host.subscribeLocale, host.getLocale);
      const [busy, setBusy] = useState(null);
      const [error, setError] = useState(null);
      const items = useMemo(
        () => deriveHiddenItems(hidden.entries, rawWorkspaces, rawSessions),
        [hidden.entries, rawWorkspaces, rawSessions],
      );

      const restoreOne = useCallback(async (workspaceId) => {
        if (busy !== null) return;
        setBusy(workspaceId);
        setError(null);
        try {
          await host.remove([workspaceId]);
          host.notify(t('restoredOneToast'), true);
        } catch (reason) {
          setError(t('restoreFailed'));
          console.warn('dsh-hidden-workspaces: restore failed', reason);
        } finally {
          setBusy(null);
        }
      }, [busy, host, t]);

      const restoreAll = useCallback(async () => {
        if (busy !== null) return;
        const ids = host.getHidden().entries.map((entry) => entry.workspaceId);
        if (ids.length === 0) return;
        setBusy('__all__');
        setError(null);
        try {
          await host.remove(ids);
          host.notify(t('restoredToast', { count: ids.length }), true);
        } catch (reason) {
          setError(t('restoreFailed'));
          console.warn('dsh-hidden-workspaces: restore all failed', reason);
        } finally {
          setBusy(null);
        }
      }, [busy, host, t]);

      const body = [];
      if (!hidden.connected && hidden.phase === 'ready') {
        body.push(h('div', {
          key: 'connection',
          className: 'dsh-hidden-ws-notice dsh-hidden-ws-notice-warn',
          role: 'status',
        }, t('disconnected')));
      }
      if (error !== null) {
        body.push(h('div', {
          key: 'error',
          className: 'dsh-hidden-ws-notice dsh-hidden-ws-notice-error',
          role: 'alert',
        }, error));
      }
      if (hidden.phase === 'pending') {
        body.push(h('div', { key: 'loading', className: 'dsh-hidden-ws-state', role: 'status' }, t('loading')));
      } else if (hidden.phase === 'error') {
        body.push(h('div', { key: 'load-error', className: 'dsh-hidden-ws-state dsh-hidden-ws-state-error', role: 'alert' },
          h('p', { className: 'dsh-hidden-ws-state-title' }, t('loadError')),
          h('p', { className: 'dsh-hidden-ws-muted' }, hidden.error?.message ?? ''),
          h('button', {
            type: 'button',
            className: 'dsh-hidden-ws-button',
            onClick: () => {
              setError(null);
              void host.reload();
            },
          }, t('retry')),
        ));
      } else if (items.length === 0) {
        body.push(h('div', { key: 'empty', className: 'dsh-hidden-ws-empty' },
          h('div', { className: 'dsh-hidden-ws-empty-icon' }, h(HiddenWorkspacesGlyph, { size: 36 })),
          h('h3', { className: 'dsh-hidden-ws-empty-title' }, t('emptyTitle')),
          h('p', { className: 'dsh-hidden-ws-empty-desc' }, t('emptyDescription')),
        ));
      } else {
        body.push(h('div', { key: 'content', className: 'dsh-hidden-ws-content' },
          h('div', { className: 'dsh-hidden-ws-toolbar' },
            h('button', {
              type: 'button',
              className: 'dsh-hidden-ws-button',
              disabled: busy !== null,
              onClick: restoreAll,
            }, t('restoreAll')),
          ),
          h('ul', { className: 'dsh-hidden-ws-list', 'aria-label': t('listLabel') },
            items.map((item) => h('li', { key: item.workspaceId, className: 'dsh-hidden-ws-row' },
              h('div', { className: 'dsh-hidden-ws-row-main' },
                h('div', { className: 'dsh-hidden-ws-row-title-line' },
                  h('span', { className: 'dsh-hidden-ws-row-title', title: item.title }, item.title),
                  item.missingWorkspace
                    ? h('span', { className: 'dsh-hidden-ws-badge dsh-hidden-ws-badge-invalid' }, t('missingWorkspace'))
                    : null,
                ),
                h('div', {
                  className: 'dsh-hidden-ws-row-path',
                  title: item.missingWorkspace ? t('missingWorkspaceHint') : item.path,
                }, item.missingWorkspace ? t('missingWorkspaceHint') : item.path),
                h('div', { className: 'dsh-hidden-ws-row-meta' },
                  h('span', null, t('sessionCount', { count: item.sessionCount })),
                  h('span', { 'aria-hidden': 'true' }, '·'),
                  h('span', null, t('hiddenAt', { time: formatDateTime(item.hiddenAt, locale) })),
                  item.running > 0
                    ? h('span', { className: 'dsh-hidden-ws-pill dsh-hidden-ws-pill-running' }, t('runningCount', { count: item.running }))
                    : null,
                ),
              ),
              h('button', {
                type: 'button',
                className: 'dsh-hidden-ws-button dsh-hidden-ws-restore',
                disabled: busy !== null,
                'aria-label': `${t('restoreOne')} ${item.title}`,
                onClick: () => { void restoreOne(item.workspaceId); },
              }, busy === item.workspaceId ? t('loading') : t('restore')),
            )),
          ),
        ));
      }

      return h('section', {
        className: 'dsh-hidden-ws-page',
        'aria-label': t('nav'),
        'aria-busy': hidden.phase === 'pending' ? 'true' : 'false',
      },
      h('header', { className: 'dsh-hidden-ws-header' },
        h('div', { className: 'dsh-hidden-ws-heading' },
          h('h2', { className: 'dsh-hidden-ws-title' }, t('title')),
          h('p', { className: 'dsh-hidden-ws-description' }, t('description')),
        ),
        h('span', { className: 'dsh-hidden-ws-count' }, t('countPill', { count: items.length })),
      ),
      ...body);
    }

    async function apiRequest(path, options = {}) {
      const method = options.method ?? 'GET';
      const headers = { Accept: 'application/json' };
      if (method !== 'GET') {
        headers['content-type'] = 'application/json';
        headers[PLUGIN_HEADER] = PLUGIN_HEADER_VALUE;
      }
      let response;
      try {
        response = await fetch(API_PREFIX + path, {
          method,
          headers,
          credentials: 'same-origin',
          signal: options.signal,
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        });
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        const failure = new Error(error?.message || 'network request failed');
        failure.code = 'network';
        throw failure;
      }
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || !isPlainObject(payload) || payload.ok !== true) {
        const failure = new Error(payload?.error?.message || `request failed (${response.status})`);
        failure.code = payload?.error?.code || `http-${response.status}`;
        failure.status = response.status;
        throw failure;
      }
      return payload.data;
    }

    return {
      inject: ['slots', 'locale', 'contextMenus', 'workspaces', 'sessions', 'uiSession', 'uiSession.sessionStatus'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, { en: DICT_EN, zh: DICT_ZH }),
          'hidden-workspaces: locale',
        );
        const t = ctx.locale.bind(NS);

        ctx.effect(() => {
          if (typeof document === 'undefined') return () => {};
          const existing = document.getElementById(STYLESHEET_ID);
          if (existing) existing.remove();
          const link = document.createElement('link');
          link.id = STYLESHEET_ID;
          link.rel = 'stylesheet';
          link.href = `${API_PREFIX}/client.css`;
          link.dataset.dshHiddenWorkspaces = 'true';
          (document.head ?? document.documentElement).appendChild(link);
          return () => { link.remove(); };
        }, 'hidden-workspaces: stylesheet');

        const injected = typeof window !== 'undefined'
          ? parseStateSnapshot(window[GLOBAL_NAME])
          : null;
        const hiddenStore = createHiddenStore({
          phase: injected ? 'ready' : 'pending',
          epoch: injected?.epoch ?? null,
          revision: injected?.revision ?? 0,
          entries: injected?.entries ?? [],
          connected: false,
          error: null,
        });
        let hiddenIdSet = new Set((injected?.entries ?? []).map((entry) => entry.workspaceId));
        let hiddenVersion = 0;

        const rawWorkspaces = ctx.workspaces?.list;
        const rawSessions = ctx.sessions?.list;
        const rawWorkspacesGet = rawWorkspaces?.getSnapshot;
        const rawWorkspacesSubscribe = rawWorkspaces?.subscribe;
        const rawSessionsGet = rawSessions?.getSnapshot;
        const rawSessionsSubscribe = rawSessions?.subscribe;
        const rawSearch = ctx.sessions?.search;
        const workspacesShapeOk = rawWorkspaces !== null
          && typeof rawWorkspaces === 'object'
          && typeof rawWorkspacesGet === 'function'
          && typeof rawWorkspacesSubscribe === 'function';
        const sessionsShapeOk = rawSessions !== null
          && typeof rawSessions === 'object'
          && typeof rawSessionsGet === 'function'
          && typeof rawSessionsSubscribe === 'function';
        const searchShapeOk = typeof rawSearch === 'function';
        const warned = new Set();
        let disposed = false;
        let hiddenSessionIds = new Set();
        let hiddenSessionVersion = 0;
        let lastRawWorkspaceSnapshot = null;
        let lastHiddenVersion = -1;
        let sessionWakeNeeded = false;
        let workspaceCache = { base: null, hiddenVersion: -1, result: null };
        let sessionCache = { base: null, hiddenVersion: -1, sessionVersion: -1, result: null };
        const wrappedWorkspaceSubscribers = new Set();
        const wrappedSessionSubscribers = new Set();
        let workspacesInstalled = false;
        let sessionsInstalled = false;
        let searchInstalled = false;
        let workspaceMethodState = null;
        let sessionMethodState = null;
        let searchMethodState = null;
        let rawWorkspacesUnsubscribe = null;

        function warnOnce(key, message) {
          if (warned.has(key)) return;
          warned.add(key);
          console.warn(`dsh-hidden-workspaces: ${message}`);
        }

        function getRawWorkspaces() {
          if (!workspacesShapeOk) return EMPTY_WORKSPACES;
          try {
            const snapshot = rawWorkspacesGet.call(rawWorkspaces);
            return workspaceSnapshotValid(snapshot) ? snapshot : EMPTY_WORKSPACES;
          } catch (error) {
            warnOnce('raw-workspaces', `cannot read workspaces: ${error?.message ?? error}`);
            return EMPTY_WORKSPACES;
          }
        }

        function getRawSessions() {
          if (!sessionsShapeOk) return EMPTY_SESSIONS;
          try {
            const snapshot = rawSessionsGet.call(rawSessions);
            return sessionSnapshotValid(snapshot) ? snapshot : EMPTY_SESSIONS;
          } catch (error) {
            warnOnce('raw-sessions', `cannot read sessions: ${error?.message ?? error}`);
            return EMPTY_SESSIONS;
          }
        }

        function refreshHiddenSessionIds() {
          const base = getRawWorkspaces();
          if (base === EMPTY_WORKSPACES) {
            lastRawWorkspaceSnapshot = null;
            lastHiddenVersion = hiddenVersion;
            if (hiddenSessionIds.size > 0) {
              hiddenSessionIds = new Set();
              hiddenSessionVersion += 1;
              sessionWakeNeeded = true;
              return true;
            }
            return false;
          }
          if (base === lastRawWorkspaceSnapshot && hiddenVersion === lastHiddenVersion) return false;
          lastRawWorkspaceSnapshot = base;
          lastHiddenVersion = hiddenVersion;
          const next = new Set();
          for (const workspace of base.items) {
            if (!hiddenIdSet.has(workspace.workspaceId)) continue;
            for (const sessionId of workspace.sessionIds) {
              if (typeof sessionId === 'string' && sessionId.length > 0) next.add(sessionId);
            }
          }
          if (setsEqual(next, hiddenSessionIds)) return false;
          hiddenSessionIds = next;
          hiddenSessionVersion += 1;
          sessionWakeNeeded = true;
          return true;
        }

        function notifyRawWorkspaceListeners() {
          try {
            const listeners = rawWorkspaces?.listeners;
            if (listeners instanceof Set && listeners.size > 0) {
              for (const listener of [...listeners]) {
                try {
                  listener();
                } catch (error) {
                  console.warn('dsh-hidden-workspaces: workspace listener failed', error);
                }
              }
              return;
            }
          } catch {
            // Fall through to the listeners observed through our wrapper.
          }
          for (const listener of [...wrappedWorkspaceSubscribers]) {
            try {
              listener();
            } catch (error) {
              console.warn('dsh-hidden-workspaces: workspace listener failed', error);
            }
          }
        }

        function invalidateWorkspaces() {
          if (disposed) return;
          try {
            if (typeof rawWorkspaces?.invalidate === 'function') {
              rawWorkspaces.invalidate();
              return;
            }
          } catch (error) {
            warnOnce('workspace-invalidate', `workspace invalidate failed: ${error?.message ?? error}`);
          }
          notifyRawWorkspaceListeners();
        }

        function wakeSessionsInternal() {
          try {
            if (typeof rawSessions?.set === 'function' && sessionsShapeOk) {
              const base = rawSessionsGet.call(rawSessions);
              if (isPlainObject(base)) {
                rawSessions.set({ ...base });
                return;
              }
            }
          } catch (error) {
            warnOnce('session-set', `session wake via set failed: ${error?.message ?? error}`);
          }
          try {
            if (typeof ctx.sessions?.refresh === 'function') {
              const pending = ctx.sessions.refresh();
              if (pending && typeof pending.catch === 'function') pending.catch(() => {});
              return;
            }
          } catch (error) {
            warnOnce('session-refresh', `session refresh failed: ${error?.message ?? error}`);
          }
          try {
            const listeners = rawSessions?.listeners;
            if (listeners instanceof Set && listeners.size > 0) {
              for (const listener of [...listeners]) {
                try {
                  listener();
                } catch (error) {
                  console.warn('dsh-hidden-workspaces: session listener failed', error);
                }
              }
              return;
            }
          } catch {
            // Fall through to the listeners observed through our wrapper.
          }
          for (const listener of [...wrappedSessionSubscribers]) {
            try {
              listener();
            } catch (error) {
              console.warn('dsh-hidden-workspaces: session listener failed', error);
            }
          }
        }

        function wakeSessions() {
          if (disposed) return;
          wakeSessionsInternal();
        }

        function flushSessionWake() {
          if (!sessionWakeNeeded) return;
          sessionWakeNeeded = false;
          wakeSessions();
        }

        function onRawWorkspacesChange() {
          if (disposed) return;
          refreshHiddenSessionIds();
          flushSessionWake();
        }

        function filteredWorkspaceGet() {
          if (disposed) return rawWorkspacesGet.call(rawWorkspaces);
          const base = rawWorkspacesGet.call(rawWorkspaces);
          if (hiddenIdSet.size === 0 || !workspaceSnapshotValid(base)) return base;
          if (workspaceCache.base === base && workspaceCache.hiddenVersion === hiddenVersion) {
            return workspaceCache.result;
          }
          const items = base.items.filter((workspace) => !hiddenIdSet.has(workspace.workspaceId));
          const result = items.length === base.items.length ? base : { ...base, items };
          workspaceCache = { base, hiddenVersion, result };
          return result;
        }

        function wrappedWorkspaceSubscribe(listener) {
          wrappedWorkspaceSubscribers.add(listener);
          let unsubscribe = null;
          try {
            unsubscribe = rawWorkspacesSubscribe.call(rawWorkspaces, listener);
          } catch (error) {
            warnOnce('workspace-subscribe', `workspace subscribe failed: ${error?.message ?? error}`);
          }
          return () => {
            wrappedWorkspaceSubscribers.delete(listener);
            try {
              unsubscribe?.();
            } catch {
              // The source may already be disposed.
            }
          };
        }

        function filteredSessionGet() {
          if (disposed) return rawSessionsGet.call(rawSessions);
          const base = rawSessionsGet.call(rawSessions);
          if (!sessionSnapshotValid(base)) return base;
          refreshHiddenSessionIds();
          if (hiddenSessionIds.size === 0) return base;
          if (sessionCache.base === base
            && sessionCache.hiddenVersion === hiddenVersion
            && sessionCache.sessionVersion === hiddenSessionVersion) {
            return sessionCache.result;
          }
          let changed = false;
          const ids = [];
          for (const id of base.ids) {
            if (hiddenSessionIds.has(id)) changed = true;
            else ids.push(id);
          }
          const byId = {};
          for (const [id, row] of Object.entries(base.byId)) {
            if (hiddenSessionIds.has(id) && !(isPlainObject(row) && row.retainedBy && row.retainedBy.mainView > 0)) {
              changed = true;
              continue;
            }
            byId[id] = row;
          }
          const result = changed ? { ...base, ids, byId } : base;
          sessionCache = { base, hiddenVersion, sessionVersion: hiddenSessionVersion, result };
          return result;
        }

        function wrappedSessionSubscribe(listener) {
          wrappedSessionSubscribers.add(listener);
          let unsubscribe = null;
          try {
            unsubscribe = rawSessionsSubscribe.call(rawSessions, listener);
          } catch (error) {
            warnOnce('session-subscribe', `session subscribe failed: ${error?.message ?? error}`);
          }
          return () => {
            wrappedSessionSubscribers.delete(listener);
            try {
              unsubscribe?.();
            } catch {
              // The source may already be disposed.
            }
          };
        }

        async function wrappedSearch(query, signal) {
          const result = await rawSearch.call(ctx.sessions, query, signal);
          if (disposed) return result;
          if (!result || result.ok !== true || !isPlainObject(result.value) || !Array.isArray(result.value.items)) {
            return result;
          }
          refreshHiddenSessionIds();
          if (hiddenSessionIds.size === 0) return result;
          const items = result.value.items.filter((item) => !(isPlainObject(item)
            && typeof item.sessionId === 'string'
            && hiddenSessionIds.has(item.sessionId)));
          if (items.length === result.value.items.length) return result;
          return { ...result, value: { ...result.value, items } };
        }

        function restoreOwnMethod(target, key, state) {
          if (!state) return;
          try {
            if (state.hadOwn) target[key] = state.original;
            else delete target[key];
          } catch (error) {
            console.warn(`dsh-hidden-workspaces: cannot restore ${key}`, error);
          }
        }

        function installProjection() {
          if (workspacesShapeOk) {
            const getState = {
              hadOwn: Object.prototype.hasOwnProperty.call(rawWorkspaces, 'getSnapshot'),
              original: rawWorkspaces.getSnapshot,
            };
            const subscribeState = {
              hadOwn: Object.prototype.hasOwnProperty.call(rawWorkspaces, 'subscribe'),
              original: rawWorkspaces.subscribe,
            };
            try {
              rawWorkspaces.getSnapshot = filteredWorkspaceGet;
              rawWorkspaces.subscribe = wrappedWorkspaceSubscribe;
              workspaceMethodState = { get: getState, subscribe: subscribeState };
              workspacesInstalled = true;
            } catch (error) {
              restoreOwnMethod(rawWorkspaces, 'getSnapshot', getState);
              restoreOwnMethod(rawWorkspaces, 'subscribe', subscribeState);
              warnOnce('workspace-wrap', `cannot wrap workspaces.list: ${error?.message ?? error}`);
            }
          } else {
            warnOnce('workspace-shape', 'workspaces.list shape is unsupported; leaving workspaces visible');
          }

          if (sessionsShapeOk) {
            const getState = {
              hadOwn: Object.prototype.hasOwnProperty.call(rawSessions, 'getSnapshot'),
              original: rawSessions.getSnapshot,
            };
            const subscribeState = {
              hadOwn: Object.prototype.hasOwnProperty.call(rawSessions, 'subscribe'),
              original: rawSessions.subscribe,
            };
            try {
              rawSessions.getSnapshot = filteredSessionGet;
              rawSessions.subscribe = wrappedSessionSubscribe;
              sessionMethodState = { get: getState, subscribe: subscribeState };
              sessionsInstalled = true;
            } catch (error) {
              restoreOwnMethod(rawSessions, 'getSnapshot', getState);
              restoreOwnMethod(rawSessions, 'subscribe', subscribeState);
              warnOnce('session-wrap', `cannot wrap sessions.list: ${error?.message ?? error}`);
            }
          } else {
            warnOnce('session-shape', 'sessions.list shape is unsupported; leaving sessions visible');
          }

          if (searchShapeOk) {
            const hadOwn = Object.prototype.hasOwnProperty.call(ctx.sessions, 'search');
            try {
              ctx.sessions.search = wrappedSearch;
              searchMethodState = { hadOwn, original: rawSearch };
              searchInstalled = true;
            } catch (error) {
              restoreOwnMethod(ctx.sessions, 'search', { hadOwn, original: rawSearch });
              warnOnce('search-wrap', `cannot wrap sessions.search: ${error?.message ?? error}`);
            }
          } else {
            warnOnce('search-shape', 'sessions.search is unavailable; content search is not filtered');
          }

          if (workspacesShapeOk) {
            try {
              rawWorkspacesUnsubscribe = rawWorkspacesSubscribe.call(rawWorkspaces, onRawWorkspacesChange);
            } catch (error) {
              warnOnce('workspace-membership', `cannot watch workspace membership: ${error?.message ?? error}`);
            }
          }
          refreshHiddenSessionIds();
          if (hiddenIdSet.size > 0) {
            invalidateWorkspaces();
            flushSessionWake();
          }
        }

        function disposeProjection() {
          const anyRestored = workspacesInstalled || sessionsInstalled || searchInstalled;
          if (workspacesInstalled) {
            restoreOwnMethod(rawWorkspaces, 'getSnapshot', workspaceMethodState?.get);
            restoreOwnMethod(rawWorkspaces, 'subscribe', workspaceMethodState?.subscribe);
            workspacesInstalled = false;
            workspaceMethodState = null;
          }
          if (sessionsInstalled) {
            restoreOwnMethod(rawSessions, 'getSnapshot', sessionMethodState?.get);
            restoreOwnMethod(rawSessions, 'subscribe', sessionMethodState?.subscribe);
            sessionsInstalled = false;
            sessionMethodState = null;
          }
          if (searchInstalled) {
            restoreOwnMethod(ctx.sessions, 'search', searchMethodState);
            searchInstalled = false;
            searchMethodState = null;
          }
          if (typeof rawWorkspacesUnsubscribe === 'function') {
            try {
              rawWorkspacesUnsubscribe();
            } catch {
              // Best effort.
            }
            rawWorkspacesUnsubscribe = null;
          }
          if (anyRestored) {
            try {
              if (typeof rawWorkspaces?.invalidate === 'function') rawWorkspaces.invalidate();
              else notifyRawWorkspaceListeners();
            } catch {
              notifyRawWorkspaceListeners();
            }
            wakeSessionsInternal();
          }
        }

        function setHiddenEntries(entries) {
          const nextSet = new Set(entries.map((entry) => entry.workspaceId));
          const changed = !setsEqual(nextSet, hiddenIdSet);
          if (changed) {
            hiddenIdSet = nextSet;
            hiddenVersion += 1;
          }
          refreshHiddenSessionIds();
          if (changed) invalidateWorkspaces();
          flushSessionWake();
        }

        function applySnapshot(raw, source) {
          const parsed = parseStateSnapshot(raw);
          if (!parsed) {
            warnOnce(`snapshot-${source}`, `ignored invalid ${source} state snapshot`);
            return { valid: false, accepted: false };
          }
          const current = hiddenStore.getSnapshot();
          if (current.phase === 'ready'
            && current.epoch === parsed.epoch
            && parsed.revision <= current.revision) {
            return { valid: true, accepted: false };
          }
          setHiddenEntries(parsed.entries);
          hiddenStore.set({
            phase: 'ready',
            epoch: parsed.epoch,
            revision: parsed.revision,
            entries: parsed.entries,
            error: null,
          });
          return { valid: true, accepted: true };
        }

        installProjection();

        const controller = new AbortController();
        let eventSource = null;
        let pollTimer;
        let loadInFlight = null;

        function setConnected(connected) {
          if (disposed) return;
          hiddenStore.set({ connected });
        }

        function stopPolling() {
          if (pollTimer !== undefined) {
            clearInterval(pollTimer);
            pollTimer = undefined;
          }
        }

        function startPolling() {
          if (disposed || pollTimer !== undefined) return;
          pollTimer = setInterval(() => { void loadState(); }, POLL_INTERVAL_MS);
          pollTimer.unref?.();
        }

        async function loadState() {
          if (disposed) return;
          if (loadInFlight) return loadInFlight;
          const current = hiddenStore.getSnapshot();
          if (current.phase === 'error') hiddenStore.set({ phase: 'pending', error: null });
          loadInFlight = (async () => {
            try {
              const data = await apiRequest('/state', { signal: controller.signal });
              if (disposed) return;
              const result = applySnapshot(data, 'state');
              if (!result.valid && hiddenStore.getSnapshot().phase === 'pending') {
                hiddenStore.set({
                  phase: 'error',
                  error: { code: 'invalid-state', message: 'invalid state snapshot' },
                });
              }
            } catch (error) {
              if (disposed || error?.name === 'AbortError') return;
              const latest = hiddenStore.getSnapshot();
              if (latest.phase !== 'ready') {
                hiddenStore.set({
                  phase: 'error',
                  error: { code: error?.code || 'network', message: error?.message || 'request failed' },
                });
              } else {
                console.warn('dsh-hidden-workspaces: state refresh failed', error);
              }
            }
          })().finally(() => { loadInFlight = null; });
          return loadInFlight;
        }

        function connectEvents() {
          if (disposed || typeof EventSource !== 'function') {
            startPolling();
            return;
          }
          try {
            eventSource = new EventSource(`${API_PREFIX}/events`, { withCredentials: true });
            eventSource.onopen = () => {
              if (disposed) return;
              setConnected(true);
              stopPolling();
            };
            eventSource.onmessage = (event) => {
              if (disposed) return;
              let data;
              try {
                data = JSON.parse(event.data);
              } catch {
                warnOnce('sse-json', 'ignored malformed SSE message');
                return;
              }
              applySnapshot(data, 'sse');
            };
            eventSource.onerror = () => {
              if (disposed) return;
              setConnected(false);
              startPolling();
            };
          } catch (error) {
            warnOnce('eventsource', `cannot open event stream: ${error?.message ?? error}`);
            setConnected(false);
            startPolling();
          }
        }

        async function removeHidden(workspaceIds) {
          const data = await apiRequest('/remove', {
            method: 'POST',
            body: { workspaceIds },
            signal: controller.signal,
          });
          const result = applySnapshot(data, 'remove');
          if (!result.valid) throw new Error(t('loadError'));
          return data;
        }

        async function hideWorkspace(workspaceId, displayTitle) {
          if (hiddenStore.getSnapshot().phase !== 'ready') await loadState();
          if (hiddenStore.getSnapshot().phase !== 'ready') throw new Error(t('notReady'));
          const data = await apiRequest('/hide', {
            method: 'POST',
            body: { workspaceId },
            signal: controller.signal,
          });
          const result = applySnapshot(data, 'hide');
          if (!result.valid) throw new Error(t('loadError'));
          const name = typeof displayTitle === 'string' && displayTitle !== '' ? displayTitle : workspaceId;
          ctx.contextMenus.notify(t('hiddenToast', { name }), true, {
            label: t('undo'),
            run: async () => {
              await removeHidden([workspaceId]);
              ctx.contextMenus.notify(t('restoredOneToast'), true);
            },
            failureLabel: t('undoFailed'),
          });
        }

        const settingsHost = {
          subscribeHidden: (listener) => hiddenStore.subscribe(listener),
          getHidden: () => hiddenStore.getSnapshot(),
          subscribeRawWorkspaces: (listener) => {
            if (!workspacesShapeOk) return () => {};
            try {
              return rawWorkspacesSubscribe.call(rawWorkspaces, listener);
            } catch {
              return () => {};
            }
          },
          getRawWorkspaces: () => getRawWorkspaces(),
          subscribeRawSessions: (listener) => {
            if (!sessionsShapeOk) return () => {};
            try {
              return rawSessionsSubscribe.call(rawSessions, listener);
            } catch {
              return () => {};
            }
          },
          getRawSessions: () => getRawSessions(),
          subscribeLocale: (listener) => ctx.locale.subscribe(listener),
          getLocale: () => ctx.locale.getSnapshot().active,
          remove: removeHidden,
          reload: () => loadState(),
          notify: (text, success, action) => ctx.contextMenus.notify(text, success, action),
        };

        ctx.slots.inject('contextMenu.icon', () =>
          ctx.slots.register(
            { name: 'contextMenu.icon', key: 'hidden-workspaces.hide' },
            (props) => h(HiddenWorkspacesGlyph, { size: props?.size ?? 16 }),
          ));

        ctx.slots.inject('settings.section.icon', () =>
          ctx.slots.register(
            { name: 'settings.section.icon', id: 'hidden-workspaces' },
            (props) => h(HiddenWorkspacesGlyph, { size: props?.size ?? 18, active: props?.active === true }),
          ));

        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'hidden-workspaces',
              order: 26,
              label: () => t('nav'),
            },
            (props) => h(SettingsPage, { ...props, ctx, host: settingsHost, t }),
          ));

        ctx.effect(() => ctx.contextMenus.register({
          id: 'hidden-workspaces.hide',
          target: 'workspace',
          order: 260,
          resolve: ({ workspaceId, displayTitle }) => {
            if (hiddenStore.getSnapshot().entries.some((entry) => entry.workspaceId === workspaceId)) return [];
            return [{
              id: 'hide',
              label: t('hideWorkspace'),
              icon: { key: 'hidden-workspaces.hide' },
              separatorBefore: true,
              failureLabel: t('hideFailed'),
              run: async () => { await hideWorkspace(workspaceId, displayTitle); },
            }];
          },
        }), 'hidden-workspaces: workspace menu');

        ctx.effect(() => () => {
          if (disposed) return;
          disposed = true;
          controller.abort();
          try {
            eventSource?.close();
          } catch {
            // Best effort.
          }
          eventSource = null;
          stopPolling();
          disposeProjection();
        }, 'hidden-workspaces: client lifetime');

        connectEvents();
        void loadState();
      },
    };
  },
});
