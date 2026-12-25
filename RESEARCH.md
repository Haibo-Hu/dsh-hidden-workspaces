# 研究记录：dsh-hidden-workspaces

> 日期：2026-12-25。仅记录在**当前运行安装**中核实的事实，以及仍需在真实页面里验证的假设。
> 运行时版本、源码路径和 profile 事实比网上文档优先。

## 1. 运行环境

| 项 | 值 |
|---|---|
| 运行中的 DSH | `0.3.0-rc.2`（`cordis_inspect` → Host/Runtime/getVersion） |
| 传输面 | Desktop，profile `desktop` |
| Profile 目录 | `C:\Users\huhaibo\.dsh\profiles\desktop` |
| DSH 安装目录 | `E:\DeepSeek Harness\resources\app.asar\dsh` |
| 当前 Web GUI | `http://127.0.0.1:8062` |
| Node / npm / pnpm / git | Node `v24.12.0`；npm、pnpm、git 均可用 |
| 官方工作区存储 | `C:\Users\huhaibo\.dsh\storages\workspace.json`（JSON backend，unit `workspace` v2） |
| 本插件预期存储 | `C:\Users\huhaibo\.dsh\storages\workspace_hide.json`（unit `workspace_hide` v1） |

已安装且与本次工作直接相关的 profile 插件：

- `dsh-session-recycle-bin` `0.5.0`：设置页/批量/确认/撤销的风格基准；Host 端使用 `webServer` 路由。
- `dsh-better-sidebar` `0.35.1`：大量读取 `ctx.sessions.list`（`byId`/`ids`/`subscribe`），必须一起实测。
- 其余已安装：`@linxin666/dsh-client-ui-skill-explorer`、`dsh-context`、`dsh-pet`、`dsh-univer-office`、`dshmarket`。

**依赖解析事实**：Desktop profile 的 `node_modules` 没有 `@deepseek-ai/*` 包（只有插件依赖，例如 `zod`、`ws`）。因此第三方 Host 插件不能假设可以 `import '@deepseek-ai/dsh-*'`；应使用注入的服务。插件自己的依赖需要写在 manifest 里。客户端同理只能 `require('react')`，不要按包名加载官方 Client 包。

## 2. 工作区菜单（已核实）

DSH 0.3.0-rc.2 已经有官方工作区菜单扩展点，不再需要旧资料里说的 DOM 注入。

- `ui-workspace` 为工作区声明 target：

  ```ts
  // @deepseek-ai/dsh-client-ui-workspace/src/client/contract/slots.ts
  workspace: { readonly workspaceId: WorkspaceId; readonly path: string; readonly displayTitle: string }
  ```

- 官方自己就用这个 target 注册重命名/删除/归档全部会话：
  `ui-workspace/src/client/index.ts` 的 `ctx.contextMenus.register({ target: 'workspace', ... })`，order 分别为 `100`（rename）、`250`（archiveAllSessions）、`300`（delete）。
- 工作区行右键和「⋯」按钮共用同一个 `workspace` target（README 与源码均确认）。
- 贡献接口（`dsh-client-ui-context-menu/src/client/types.ts`）：

  ```ts
  ctx.contextMenus.register({
    id: 'hidden-workspaces.hide',
    target: 'workspace',
    order: 260,
    resolve: (target) => [{ id, label, icon: { key }, separatorBefore, run }],
  })
  ```

  `resolve` 可以返回 Promise；失败时用 action 的 `failureLabel` 给恢复提示。
- 菜单图标：`ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({ name: 'contextMenu.icon', key }, Icon))`；key 要与 action 的 `icon.key` 一致。
- 共享 Toast / 撤销：`ctx.contextMenus.notify(text, success?, { label, run, failureLabel })`，实现在
  `dsh-client-ui-context-menu/src/client/index.ts`，用官方 Toast 呈现，可带一个文本动作。
- 因此本插件可以完全走官方 menu/icon/notify，不做 DOM 注入。

**待核实**：`contextMenus` 没出现在 `cordis_inspect` 的 Client `Service.listService` 目录里；但源码确实 `ctx.provide('contextMenus', ...)`，且 `ui-workspace` 在 `inject` 中列出它。按官方源码使用，安装后用 live slot/onboarding 验证。

## 3. 侧栏、选择器、搜索的数据来源（已核实，无公开过滤钩子）

### 3.1 官方 UI 读取的数据

- 侧栏基于 `dsh-client-ui-workspace`：
  - `ctx.slots.provideRoot({ hooks: { workspaces: workspaces.list }, ... })`（`ui-workspace/src/client/index.ts`）。
  - `ctx.slots.provideRoot({ hooks: { sessions: ctx.sessions.list }, ... })`（`dsh-client-ui-session/src/client/index.ts`）。
  - `WorkspaceBrowser`、`WorkspacePicker`、`workspace.picker` Factory 都读这些全局 hook。
  - `WorkspaceBrowser` 的派生逻辑在 `tree.ts`：
    - `groupByWorkspace()` 用 `workspace.sessionIds` 填 `accounted`，未计入的会话会进 `UNGROUPED_KEY`。
    - 因此**只过滤 `workspaces.items` 一定让隐藏工作区的会话掉进「未分组」**。
  - `useSessions` 与 `useWorkspaces` 的源对象分别是
    `ctx.sessions.list` 与 `ctx.workspaces.list`。
- `ui-workspace` 的 `startSession()`、`openWorkspace()`、`restoreSelection()`、`recentWorkspace()` 也读这两个源。
- `ui-session` 的 `publishMain()` 用 `sessions.list.byId` 找 `retainedBy.mainView > 0` 的会话，决定主视图绑定。
- `ui-settings-general` 的 onboarding 判断也读 `useSessions` 的 `byId`。
- `dsh-better-sidebar` 的 client bundle 里大量直接调用 `ctx.sessions.list.getSnapshot()` / `.subscribe()` / `.byId`。

### 3.2 没有官方过滤扩展点

旧参考插件 `roekdnd/dsh-hide-workspace` 的调研（README 里的 "Why the DOM and not the data layer"）指出：

- `sidebar.workspaces` 没有工作区级别的过滤 slot。
- 用 `ctx.slots.provideRoot({ hooks: { workspaces: ... } })` 覆盖会抛 `duplicate root standard hook`。
- 在 `workspace.json` 里加自定义字段会被 zod strip 掉。
- 所以它用 DOM + `data-row-key` 实现，并记录了一大堆 DOM 失效风险。

`@yupaoa/dsh-workspace-hide` 采用更接近数据的做法：在 `ctx.get('workspaces').list` 这个对象上包装
`getSnapshot`/`subscribe`，按隐藏 id 过滤 `items`；隐藏变化时优先调用该 model 的私有 `invalidate()` 叫醒已订阅的官方组件。它**故意**不处理会话过滤，所以隐藏工作区的会话会进「未分组」。

### 3.3 本插件要同时解决的两个问题

1. **不能只过滤 workspace**：过滤后其会话会成为 stray，进「未分组」。
2. **不能简单从 `sessions.list` 移除所有隐藏会话**：`ui-session` 的主视图绑定、`SettingsRoot` 的 onboarding、better-sidebar 等会看不到当前打开的隐藏会话，甚至出现主视图打不开。用户已确认允许从通知/审批直接打开隐藏会话，并保持主视图显示。

### 3.4 计划采用的投影规则（已设计，待实现验证）

- **workspaces**：`items` 去掉 hidden 的 workspaceId；其余字段（archive/pin/order 等）原样保留。
- **sessions**：
  - `ids` 去掉所有 hidden 会话。
  - `byId` 去掉所有 hidden 会话，**除了** `retainedBy.mainView > 0` 的当前主会话。
  - `projectionsBySession` 可以保留原样（它只是已加载投影缓存；也可去掉 hidden 非主会话的 key，实施时再验证）。
  - 这不是官方数据变化，只是投影；`ui-session` 自己允许 `byId` 包含不在 `ids` 里的 retained 行（源码注释明确：只有 `ids` 表达 Host-list membership）。
- **搜索**：包装 `ctx.sessions.search()`，从返回的 `RemoteResult` 中移除所有 hidden 会话（包括当前主会话，保证搜索不泄露）。本地元数据搜索基于过滤后的 `sessions.ids`，自然不命中。
- **菜单/设置**：只读 `byId`/`ids` 的外部插件（如 better-sidebar）会看到过滤后的列表；当前主会话因例外汇存在 `byId`，其会话内容/标题仍可用。
- **唤醒已订阅组件**（因为插件可能在官方组件已经订阅后才 apply）：
  - workspaces：`ctx.workspaces.list` 是 `ClientWorkspaceModel`；它有私有 `invalidate()`（源码 `model.ts`），调用后微任务刷新所有订阅者。作为失败回退，可以遍历 `source.listeners`（Set）或仅通知本插件追踪到的监听器。
  - sessions：`ctx.sessions.list` 是 SnapshotStore（`ClientSessions` 在 `service.ts` 用 `createSnapshotStore` 创建，`projectList()` 调 `.set(...)`）。可用 `.set(<raw 的浅拷贝>)` 触发通知而不改变数据内容；若 `.set` 不存在，退回 `ctx.sessions.refresh()`（会走一次 Host list）或遍历 listeners。实施时做 shape check，并在不匹配时 fail-open。
  - 隐藏状态变化或原始工作区成员变化时，重新计算 hidden 会话集合并唤醒 sessions 订阅者。
- **启动防闪**：Host 通过 `webserver/index-inject` 在 index 中放一个 `global` 行，客户端在 apply 时同步读取并先安装投影；之后 SSE 保持更新。

**风险**：`sessions.list` 也被非显示逻辑使用（fork 的标题去重、onboarding、recent views、better-sidebar 等）。主会话例外解决当前打开的问题；其余影响需在实现时逐项审计并测试。不得通过修改官方数据的方式绕过。

## 4. 设置页与样式（已核实）

- `dsh-client-ui-settings/src/client/contract/slots.ts` 声明：
  - `settings.section`（list，root，owner props `{ close }`）：每项注册 `id`/`order`/`label`，label 可用 thunk 做本地化。
  - `settings.section.icon`（list，root，inline，owner props `{ size, active }`）：注册 id 必须等于目标 section 的 id；没有图标时 shell 用默认齿轮。
- `ui-settings-general` 的 `SettingsRoot.tsx` 渲染 nav 和 `settings.section.view` Factory；`SettingsSectionView.tsx` 调 `renderSlot('settings.section', { close }, { only: id })`。
- `dsh-session-recycle-bin` 0.5.0 的 `client.js` 正是：
  `ctx.slots.inject('settings.section', () => ctx.slots.register({ name:'settings.section', id:'trash', order:25, label:()=>t('recycleBin') }, ...))`。
  它还在 `settings.section.icon` 上做 DOM 图标替换；本插件不需要这样做，直接用官方 icon slot。
- 样式基准：`dsh-session-recycle-bin/client.css`；使用 `--dsw-alias-*` 主题变量，浅/深色自适应。不要从官方 `@deepseek-ai/dsh-client-ui-primitives` 导入组件；自己写控件和样式。
- 确认框：回收站用页面内 fixed overlay + dialog（非 `shell.overlay`）；本插件可沿用。`@yupaoa` 则把清空确认框注册到 `shell.overlay`。两者都可行；计划采用设置页内模态，保持与回收站一致。
- 共享 Toast：用 `contextMenus.notify`，不需要自己造全局 toast。

## 5. Host 传输与持久化（已核实）

### 5.1 为什么不用 Typert Remote

- `@deepseek-ai/dsh-typert-protocol` 的 `@Remote` 需要 Typert build pipeline 生成 `typert.host.js` / `typert.remote-client.js`；客户端需要显式 `ctx.remote.$mount()` 贡献，且官方 `dsh-api-remotes` 的装配是 build-time 固定列表。
- 已安装的 `dsh-session-recycle-bin` Host 代码注释（`packages/session-trash-host/lib/index.js`）明确记录：
  DSH 的 `/api` Gateway 只分发 build-time unary route table；第三方运行时注册的 typert endpoints 从浏览器不可达（404）；支持的扩展路径是直接在 `webServer` 上注册路由。
- 因此本次选择 `webServer` HTTP 路由 + SSE，与回收站同款，无 TypeScript 构建。

### 5.2 webServer 路由

- Host `webServer.register({ kind:'exact', path, handler, auth:'required' })`；
  handler 签名 `(req, res, peer?)`。
- 非 GET 请求加 `x-dsh-plugin: dsh-hidden-workspaces` 自定义头作为 CSRF 标记（回收站的约定）；`auth:'required'` 由 WebServer 校验 Peer。
- 回收站用 `webServer.register` 注册 `/api/session-trash/*`，CSS 也是 GET 路由；这些路由在 Desktop profile 实测可用。
- SSE 没有现成服务；用同一 `webServer` 路由写 `text/event-stream`，用 `req.on('close')` 清理，并用插件 effect 在卸载时关闭全部连接。浏览器端用 `EventSource`（同源 Cookie 认证）。
- **待 Live 验证**：EventSource 在 Desktop 的 Cookie/请求信任下能否正常保持；若不行，改用 fetch streaming 或 (最后手段) 轮询。

### 5.3 启动注入

- `webServer` 的 `webserver/index-inject` 事件模式为 `emit`，签名：
  `(table: IndexInjection[], peer: PeerScope): void`。
- Host 可注册监听：仅当 `peer.principal.kind === 'owner'` 时 `table.push({ kind:'global', name:'__DSH_HIDDEN_WORKSPACES__', value: snapshot })`。
- 客户端在 apply 时同步读取 `window.__DSH_HIDDEN_WORKSPACES__`，避免首屏先显示再隐藏。
- 这只是启动快照；变更仍由 SSE 推送。

### 5.4 持久化

- 使用 `ctx.storageDomain.open(spec)`，spec 只需要 `{ name, version, tables: { hidden: { valueSchema } } }`；`storageDomain/src/index.ts` 的 `open()` 只用这些字段和 `valueSchema.parse`，不会调用 `defineDomain()`。
- 因为第三方插件不能假设可 import `@deepseek-ai/dsh-storage-domain`，计划自己构造等价 spec 对象，只从 `zod` 取 schema（profile 已有 `zod`；插件 manifest 声明 `zod` 依赖）。
- `UNIT_NAME_RE = /^[a-z][a-z0-9_]*$/`，所以域名只能用 `workspace_hide`（不能 camelCase）。表名 `hidden` 合法。
- 记录形状：`{ hiddenAt: number }`；键为 workspaceId。只存 id 与隐藏时间，不存路径、标题、会话 id。
- JSON backend 的 `single` 布局会写 `$DSH_HOME/storages/workspace_hide.json`，结构为 `{ unit, global, tables }`（与 `workspace.json` 一致）。这是本插件自己的文件；官方 `workspace.json` 不动。
- 读写经 domain 的写链串行、落盘后才 resolve；没有跨进程锁/跨进程推送（storage 子系统的已知限制）。本方案依赖单个 Host 进程；多窗口/多浏览器连同一 Host 由 SSE 同步。

### 5.5 工作区状态

- `ctx.workspaceRegistry`：
  - `list()` 返回按注册顺序的 `Workspace` 实体，`entity.sessionIds` 已按当前 header 索引过滤；
  - `get(id)` 查一个实体；
  - `Workspace.status(): Promise<'ok' | 'missing-dir'>` 可用于失效记录检查；
  - 每个 workspace 的 `sessionIds` 是成员关系的权威来源（前端原始 `workspaces.list` 也有相同信息）。
- Host 只做状态持久化与 API；标题/路径/会话数/最后活动/运行数可由客户端从**未过滤**的 workspace/session 快照派生。目录存在性必须问 Host（`workspace.status()`），计划提供 `GET .../status`。

## 6. 参考实现（只参考，不照搬）

- [`@yupaoa/dsh-workspace-hide`](https://github.com/yupaoa/dsh-workspace-hide)：包装 `workspaces.list` 的 `getSnapshot`/`subscribe`，调用私有 `invalidate()` 唤醒；隐藏项会话会落入「未分组」作为逃生口；设置页通过 `sidebar.panellist` + `main`，不是本需求要的设置页。
- [`dsh-hide-workspace` (roekdnd)](https://github.com/roekdnd/dsh-hide-workspace)：DOM 层隐藏 `data-row-key` 块；记录 `provideRoot` 重复 hook、无工作区 slot、数据过滤导致「未分组」等约束；其调研基于较旧 DSH，工作区菜单扩展点在 0.3.0-rc.2 已存在，但**数据过滤仍无公开钩子**。
- `dsh-session-recycle-bin` 0.5.0：设置页 `settings.section`、批量/确认/图标风格、`webServer` 路由 + `x-dsh-plugin` CSRF 头的 Host 端实现；本插件参考风格与传输方式，不继承其删除/归档语义。

## 7. 需要实现时验证的假设

1. `EventSource` 在 Desktop 的认证/信任策略下能连上 `webServer` exact 路由；SSE 刷新与关闭不泄漏连接。
2. `sessions.list.set(<raw shallow clone>)` 能触发所有已订阅的官方/第三方组件重读过滤快照，且不引起循环或破坏状态。
3. `workspaces.list.invalidate()` 在 0.3.0-rc.2 的实际对象上可调用；否则退回 listeners。
4. 主会话只留在 `byId`、不留在 `ids`，能让主视图正常、侧栏/搜索/选择器不出现、不产生「未分组」。
5. `better-sidebar` 的列表/任务/最近/会话切换在过滤后表现符合"全部屏蔽"；主会话仍可显示。
6. 安装/重装插件时路由、SSE、domain 能正确释放与重建，不产生重复路由泄漏。
7. 首屏通过 `webserver/index-inject` 注入的状态生效，刷新不闪出隐藏工作区。
8. 隐藏/恢复后 `workspace.json` 中目标工作区、`sessionIds`、`archivedSessionIds`、`pinnedSessionIds` 与顺序均未变化；本插件文件只出现 `workspaceId` 与 `hiddenAt`。

## 8. 源码定位

- 工作区 UI/菜单/数据：`E:\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-client-ui-workspace\src\client\`
- 会话 UI：`...\dsh-client-ui-session\src\client\index.ts`
- 工作区控制/model：`...\dsh-api-workspace-controller\src\client\{index,model,service}.ts`
- 会话控制/list：`...\dsh-api-session-controller\src\client\{index,sessions/service}.ts`
- 上下文菜单：`...\dsh-client-ui-context-menu\src\client\{index,types}.ts`
- 设置 slot 契约：`...\dsh-client-ui-settings\src\client\contract\slots.ts`；shell：`...\dsh-client-ui-settings-general\src\client\SettingsRoot.tsx`
- 存储：`...\dsh-storage\src\backend.ts`、`...\dsh-storage-domain\src\{index,spec,domain}.ts`
- WebServer 契约：`cordis_inspect` Host/Service/`webServer`；事件 `webserver/index-inject`。
- 回收站参考：`C:\Users\huhaibo\.dsh\profiles\desktop\node_modules\dsh-session-recycle-bin\`
- 侧栏增强参考：`C:\Users\huhaibo\.dsh\profiles\desktop\node_modules\dsh-better-sidebar\lib\client.js`
