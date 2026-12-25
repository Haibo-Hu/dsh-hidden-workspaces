# 实施计划：dsh-hidden-workspaces

> 目标 DSH：`0.3.0-rc.2`，Desktop profile `desktop`，Web 尽量兼容。
> 本文件与 `REQUIREMENTS.md`、`RESEARCH.md` 一起构成新会话的唯一事实来源。
> 记录日期：2026-12-25。

## 0. 结论摘要

- 包名：`dsh-hidden-workspaces`。
- 纯显示层：只隐藏列表投影，不归档、不移动、不删除 DSH 的工作区、会话、日志或目录。
- Host 权威状态：只存 `{ workspaceId -> hiddenAt }`，数据域 `workspace_hide`，预期文件 `$DSH_HOME/storages/workspace_hide.json`。
- 传输：`webServer` 路由 + SSE；首屏用 `webserver/index-inject` 注入初始状态；不做 Typert Remote。
- 入口：`ctx.contextMenus` 的 `workspace` target（右键与「⋯」自动共用）；管理页走 `settings.section` + `settings.section.icon`。
- 过滤：包装 `ctx.workspaces.list` 与 `ctx.sessions.list` 两个快照源；搜索再包装 `ctx.sessions.search`。
- 关键约束：**主会话例外**——当前主视图打开的隐藏会话保留在 `sessions.list.byId` 但不进 `ids`，使主视图继续工作，侧栏/搜索/选择器仍不显示，且不会产生「未分组」条目。
- 「删除」= 只移除隐藏记录；UI 叫「删除隐藏记录」，必须二次确认并说明不删除工作区、会话或文件。
- 本期不做批量隐藏、不做密码/加密/权限控制；卸载不清理隐藏记录，重装恢复；提供「清空隐藏记录」按钮。

## 1. 目标与非目标

### 目标

1. 工作区行右键与「⋯」菜单出现「隐藏工作区」；点击后工作区及其会话从侧栏各视图、侧栏搜索、选择器、@ 候选、最近/历史列表消失。
2. 会话继续运行；不归档、不移动、不改归属、不改状态、不写会话日志；审批/子代理/后台任务/定时任务/通知不被本插件取消。
3. 隐藏状态 Host 持久化，多窗口/多浏览器即时同步，重启保持。
4. 设置页管理隐藏工作区：标题、路径、会话数、隐藏时间、运行/待处理数；搜索；批量恢复、全部恢复、删除隐藏记录、清理失效记录；空态/错误/确认/提示；失效记录可显示。
5. 中英双语、浅深主题、键盘可用、风格接近 `dsh-session-recycle-bin` 0.5.0。
6. 卸载后无数据副作用；重装恢复隐藏名单；可手动清空本插件记录。

### 非目标（本期不做）

- 不归档会话，不调用官方 `archiveSession` / `archiveAllSessions`。
- 不删除/重建工作区注册，不删除目录、会话日志、投影缓存。
- 不加密码门、加密、权限控制，不拦截 API；隐藏不是安全边界。
- 不做批量隐藏（只做单个隐藏；批量恢复/删除记录要做）。
- 不替换/禁用/ fork 官方 `ui-workspace`、`ui-session`、`ui-sidebar`、`dsh-better-sidebar`。
- 不修改 profile 的 `package.json` / `cordis.patch.yml`（由 `plugin_manager` 或 Settings → Plugins 安装）。
- 不存路径、标题、会话 ID 到隐藏记录；不把 Host 状态镜像到 localStorage 作为权威（可选启动缓存仅作只读提示，首版不做）。
- 不做「显示全部/仅隐藏」的侧栏视图模式；设置页是唯一管理入口。
- 不做侧栏面板入口（例如 `sidebar.panellist`）；只做 Settings 页。
- 不在主视图加「此工作区已隐藏」横幅（可作为后续增强，本期不做）。

## 2. 架构

```
Host (lib/host.js)
  ├─ storageDomain.open(workspace_hide v1)  ── 唯一权威隐藏名单
  ├─ workspaceRegistry                       ── 校验 id / sessionIds / status()
  ├─ webServer.register:
  │    GET  /api/dsh-hidden-workspaces/state
  │    GET  /api/dsh-hidden-workspaces/status?ids=...
  │    GET  /api/dsh-hidden-workspaces/events    (SSE)
  │    GET  /api/dsh-hidden-workspaces/client.css
  │    POST /api/dsh-hidden-workspaces/hide
  │    POST /api/dsh-hidden-workspaces/remove
  └─ on('webserver/index-inject')            ── 首屏 global 注入

Client (client.js)
  ├─ hiddenStore（自身 SnapshotStore，含 state/connection 状态）
  ├─ installWorkspaceFilter(ctx.workspaces.list)
  ├─ installSessionFilter(ctx.sessions.list)  + wrap ctx.sessions.search
  ├─ hidden session ids 从「原始 workspaces 快照」派生
  ├─ contextMenus.register(workspace target)
  ├─ settings.section + settings.section.icon
  ├─ contextMenus.notify（toast + 撤销）
  └─ EventSource / fetch（同源，x-dsh-plugin 头）
```

### 2.1 Host 职责

- 启动时打开/创建 `workspace_hide` domain；读取全部记录到内存投影。
- 生成 `epoch`（每次 Host 插件启动一个随机值）与递增 `revision`。
- 每次变更：先 `await` 写入 domain（落盘后才 resolve），再更新内存、递增 revision、广播 SSE。
- 首次渲染 index 时，把当前快照作为 `window.__DSH_HIDDEN_WORKSPACES__` 注入（仅 owner peer）。
- 校验：只接受非空字符串 workspaceId；`hide` 时 workspace 必须仍在 registry；`remove` 允许清理失效记录。
- 所有路由 `auth: 'required'`；非 GET 再校验 `x-dsh-plugin: dsh-hidden-workspaces`；非 owner peer 返回 403。
- 卸载/重载：注销路由、关闭全部 SSE、关闭 domain、移除 index 注入监听；不清理数据文件。

### 2.2 Client 职责

- 读取注入的初始状态（没有则 GET `/state`），建立 `hiddenStore`。
- 只在状态 ready 后启用隐藏投影；状态不可用/形状不符时 fail-open（全部可见），不锁死界面。
- 包装两个官方快照源的 `getSnapshot`/`subscribe`，在 dispose 时**精确还原**原始函数。
- 隐藏状态或原始工作区成员变化时，重新计算 hidden session ids，并唤醒已订阅的组件。
- 发送 hide/remove 请求；成功后用返回快照更新本地 store；显示 toast（隐藏带撤销）。
- 设置页从原始（未过滤）workspace/session 快照派生标题、路径、会话数、最后活动、运行数；从 `ctx.uiSession.sessionStatus` 派生待处理数；目录失效从 Host `/status` 取得。
- SSE 断开时保留最后一次状态并显示连接状态；自动重连；组件卸载时关闭 EventSource。

## 3. 文件结构

```
E:\DSH_Projects\WorkSpaceHide\
├─ package.json                 # bundle + client + engines.dsh + zod
├─ cordis.patch.yml             # insert: id: hidden-workspaces, name: dsh-hidden-workspaces
├─ index.js                     # Host shim（内容哈希动态 import lib/host.js）
├─ lib/host.js                  # Host 实现
├─ client.js                    # 浏览器半边（window.__ModuleLoader__.load）
├─ client.css                   # 主题 token 样式（由 Host 路由提供，no-cache）
├─ locale/en.json               # 插件卡：meta.title/description
├─ locale/zh.json
├─ icon.svg                     # 原创图标
├─ README.md / README.zh.md     # 用户文档/插件详情（如无需单独 docs/DETAIL.md）
├─ test/                        # node --test 测试（Host 纯逻辑 + Client harness）
├─ REQUIREMENTS.md              # 需求 + 本轮澄清
├─ RESEARCH.md                  # 研究记录
├─ PLAN.md                      # 本文件
├─ AGENTS.md                    # 新会话项目规则
└─ .gitignore                   # node_modules/、.dsh-acl-recovery/ 等
```

### package.json 要点

```json
{
  "name": "dsh-hidden-workspaces",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "index.js",
  "exports": {
    ".": "./index.js",
    "./client": "./client.js",
    "./package.json": "./package.json",
    "./locale/*.json": "./locale/*.json",
    "./icon": "./icon.svg"
  },
  "files": [
    "index.js", "lib/host.js", "client.js", "client.css",
    "cordis.patch.yml", "locale/*.json", "icon.svg",
    "README.md", "README.zh.md"
  ],
  "engines": { "dsh": "^0.3.0-rc.2", "node": ">=20" },
  "dependencies": { "zod": "^4.6.6" },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web", "inject": ["@deepseek-ai/dsh-client-ui-settings", "@deepseek-ai/dsh-client-ui-workspace", "@deepseek-ai/dsh-client-ui-context-menu"] }
  }
}
```

- `engines.dsh` 写顶层，按运行版本 `^0.3.0-rc.2`。
- `zod` 只在 Host 用；profile 当前实际为 `4.6.7`，`^4.6.6` 可解析。发布前确认是否仍需要 `private`。
- `dsh.client.inject` 只做加载顺序/预取，实际等待由 Client 的 Cordis `inject` 与 `ctx.slots.inject` 完成；按需裁剪，不要导入这些官方包的运行时代码。
- `cordis.patch.yml`：

  ```yaml
  - insert:
      - id: hidden-workspaces
        name: dsh-hidden-workspaces
  ```

- Host shim（`index.js`）建议参考 `dsh-session-recycle-bin` 的 ESM 缓存规避方式：
  导出 `inject = ['workspaceRegistry', 'storageDomain', 'webServer']`；`apply` 中用 `readFile` + `sha256` 给出 `?v=<hash>` 再动态 `import('./lib/host.js?…')`，然后调用实现的 `apply(ctx)`。
  不要导出 `default`，避免 loader 丢掉命名 `inject`。若不采用 shim，至少要接受同进程重装后 Host 模块可能缓存的旧代码；出现「改了 Host 不生效」时优先怀疑这里。

## 4. 数据契约

### 4.1 Host 存储

文件（预期）：`$DSH_HOME/storages/workspace_hide.json`

```json
{
  "unit": { "name": "workspace_hide", "version": 1 },
  "global": null,
  "tables": {
    "hidden": {
      "<workspaceId>": { "hiddenAt": 1798167000000 }
    }
  }
}
```

- 键只是 workspaceId；值只有 `hiddenAt`（毫秒时间戳）。
- 不存路径、标题、会话 ID、业务状态。
- domain 由 `ctx.storageDomain.open(spec)` 打开，spec 直接构造（无需 import 官方 `defineDomain`/`domainTable`）：

  ```js
  import { z } from 'zod'
  const spec = {
    name: 'workspace_hide',
    version: 1,
    tables: { hidden: { valueSchema: z.object({ hiddenAt: z.number().int().nonnegative() }) } },
  }
  ```

- `UNIT_NAME_RE = /^[a-z][a-z0-9_]*$/`：所以是 `workspace_hide`，不是 `workspaceHide`。
- 单进程写链；不承诺跨 Host 进程实时同步（storage-domain 的已知限制）。多窗口/多浏览器连同一 Host 由 SSE 同步。

### 4.2 状态快照

```json
{
  "epoch": "随机 UUID，每次 Host 插件启动不同",
  "revision": 12,
  "entries": [
    { "workspaceId": "…", "hiddenAt": 1798167000000 }
  ]
}
```

- `entries` 按 `hiddenAt` 降序（展示稳定；客户端可再排序）。
- 客户端按 `(epoch, revision)` 判断新旧：同 epoch 接受更高 revision；epoch 变化视为 Host 重启，替换全部状态。
- 初始注入、GET `/state`、POST 响应、SSE 消息使用同一快照结构。

### 4.3 路由

所有路由前缀：`/api/dsh-hidden-workspaces`；`auth: 'required'`。非 GET 请求必须带
`x-dsh-plugin: dsh-hidden-workspaces`。响应统一：

```json
{ "ok": true, "data": { … } }
{ "ok": false, "error": { "code": "…", "message": "…" } }
```

| 方法 | 路径 | 作用 | 备注 |
|---|---|---|---|
| GET | `/state` | 返回当前状态快照 | 无缓存 |
| GET | `/status?ids=id1,id2` | 返回每个 id 的 `{ exists, status }` | `status` 取值：`ok` / `missing-dir` / `unknown` / `missing`；owner；数量上限保护 |
| GET | `/events` | SSE 状态流 | 连接先发当前快照；心跳注释保活；卸载时关闭 |
| GET | `/client.css` | 提供样式表 | 读 lib/client.css（相对模块定位），no-cache |
| POST | `/hide` | `{ workspaceId }` | workspace 必须存在；已隐藏则 no-op；返回快照 |
| POST | `/remove` | `{ workspaceIds: string[] }` | 恢复与「删除隐藏记录」共用；缺失的 key 是 no-op；返回快照 |

- 错误码（客户端本地化）：`forbidden`、`invalid-body`、`workspace-not-found`、`storage-unavailable`、`method-not-allowed`、`internal`。
- 非 owner peer 一律 403；Owner 判断用 route handler 的 `peer`（`peer?.principal.kind`）。如果 `peer` 缺失（测试 harness），实现时明确选择 allow 或 deny 并在测试中固定，避免生产行为含糊。
- SSE 格式：`res.writeHead(200, { 'content-type':'text/event-stream; charset=utf-8', 'cache-control':'no-cache, no-transform', connection:'keep-alive' })`，先写 `retry: 2000\n\n`，再写 `data: <json>\n\n`；每 25s 写 `: ping\n\n`。`req.on('close')` 从集合移除；插件卸载时 `res.end()` 全部。
- 路由 disposer 与 SSE 清理都挂在 `ctx.effect` 上，避免热重载后重复路径/泄漏连接。

### 4.4 首屏注入

Host 监听 `webserver/index-inject`：

```js
ctx.on('webserver/index-inject', (table, peer) => {
  if (peer?.principal?.kind !== 'owner') return
  table.push({ kind: 'global', name: '__DSH_HIDDEN_WORKSPACES__', value: stateSnapshot() })
})
```

Client 在 `apply` 时读取 `window.__DSH_HIDDEN_WORKSPACES__`；形状不符则丢弃并走 GET。

## 5. 客户端投影算法

### 5.1 状态

- `hiddenStore`：`{ phase: 'pending'|'ready'|'error', epoch, revision, entries, connected, error }`，快照身份稳定；提供 `getSnapshot`/`subscribe`。
- 维护 `hiddenIdSet`、`hiddenVersion`（每次隐藏名单变化递增）。
- 保存**原始** `rawWorkspaces.getSnapshot`、`rawSessions.getSnapshot` 和原始 `subscribe`，用于派生成员关系和完整性检查。
- 维护 `hiddenSessionIds` 缓存：当原始 workspace 快照或 hiddenVersion 变化时重算；Workspace 成员变化时唤醒 sessions 订阅者。

### 5.2 隐藏会话集合

```text
hiddenSessionIds = union(
  rawWorkspaces.items
    .filter(w => hiddenIdSet.has(w.workspaceId))
    .flatMap(w => w.sessionIds)
)
```

- 只用注册表成员关系，不用 cwd 前缀猜测（避免误伤不在该工作区的会话）。
- 隐藏工作区在注册表已不存在时，该工作区贡献空集（失效记录场景；见第 9 节）。

### 5.3 Workspace 投影

```text
filteredWorkspaceSnapshot = {
  ...base,
  items: base.items.filter(w => !hiddenIdSet.has(w.workspaceId))
}
```

- 若没有命中，返回原 `base`（保持引用稳定）。
- 保留 `archivedSessionIds`、`pinnedSessionIds`、`order` 等所有其他字段，绝不改写。
- 缓存键：`(base 身份, hiddenVersion)`。
- 唤醒：`source.invalidate?.()`；否则遍历 `source.listeners`（若为 Set）；否则通知本插件追踪的 listeners。每步 try/catch，失败不给 UI 抛错。

### 5.4 Session 投影（含主会话例外）

```text
filteredIds  = base.ids.filter(id => !hiddenSessionIds.has(id))
filteredById = {}
for (id, row) of base.byId:
  if (!hiddenSessionIds.has(id) || row.retainedBy?.mainView > 0)
    filteredById[id] = row
filteredSessionSnapshot = { ...base, ids: filteredIds, byId: filteredById }
```

- `projectionsBySession` 首版可原样保留；若发现外部遍历泄露，再删除 hidden 且非主会话的 key。
- 若结果与 base 相同（无隐藏），返回 base。
- 缓存键：`(base 身份, hiddenVersion, hiddenSessionIds 版本)`。
- 主会话例外是**唯一**保留在 `byId` 的隐藏会话；它不在 `ids`，所以不会进侧栏/未分组/搜索元数据。`ui-session` 的 `publishMain` 和 better-sidebar 的 `byId` 查询仍能找到它。
- 唤醒：优先 `source.set(<raw 浅拷贝>)`（Data 内容不变，只触发订阅者）；否则 `ctx.sessions.refresh()`；再否则遍历 listeners。`set` 仅用于通知，不得写入过滤后的数据。
- 从原始 workspace 源订阅成员变化：若 `hiddenSessionIds` 集合变化，唤醒 sessions 订阅者（因为官方 workspace 通知不一定驱动只订阅 sessions 的消费者）。

### 5.5 搜索

- 包装 `ctx.sessions.search(query, signal)`：
  - 调原始方法；`!result.ok` 原样返回。
  - `ok` 时过滤 `items` 中 `sessionId` 属于 hiddenSessionIds 的项（包含当前主会话，搜索不例外）。
  - 返回新的 `RemoteResult` 形状；不改变 `hasMore` 语义（可保留原值）。
- 本地元数据搜索由过滤后的 `sessions.ids` 自然完成；内容搜索结果由上述包装过滤。
- 放在 `ctx.effect` 中，dispose 还原原始 `search`。

### 5.6 绑定与卸载

- 安装时记录原始函数；`ctx.effect` 的 disposer 精确还原：
  - `workspaces.list.getSnapshot/subscribe`
  - `sessions.list.getSnapshot/subscribe`
  - `sessions.search`
  - 内部对 raw workspace 的订阅、EventSource、fetch AbortController、定时器。
- 不修改 `workspaces`/`sessions` 服务对象上的其他方法，不覆盖 `provideRoot`。
- 任何 shape check 失败：不包装，`console.warn` 一条以 `dsh-hidden-workspaces:` 开头的警告，界面保持原样（fail-open）。
- 不给 `sessions.list` 发 `.set` 写入隐藏快照；只在需要唤醒时用原始快照的浅拷贝触发通知。
- 不拦截 `uiWorkspace.openSession`/`retain`/`sessions.retain`（用户允许从通知/审批直接打开）。

## 6. UI 规格

### 6.1 工作区菜单

- `ctx.contextMenus.register({ id:'hidden-workspaces.hide', target:'workspace', order:260, resolve })`。
- 位置：在 `archiveAllSessions`（250）之后、`delete`（300）之前；`separatorBefore: true`，让隐藏动作与删除动作分组清晰。
- 文案：中文「隐藏工作区」；英文 "Hide workspace"。
- 图标：`workspaceHide.hide` 的 eye-off/folder 图标，注册到 `contextMenu.icon`。
- `resolve`：
  - 若当前 workspace 已在隐藏名单（理论上行已不显示，但防 stale）→ 返回 `[]`（不提供「取消隐藏」；设置页是唯一管理入口）。
  - 否则返回 action；`run` 调 `hideWorkspace(workspaceId)`。
- `run` 成功后用 `ctx.contextMenus.notify` 显示「已隐藏工作区「{name}」」并附「撤销」动作；撤销调 `remove([workspaceId])`。
- 失败：抛出错误；action 带 `failureLabel`（本地化）。若需要更具体错误，可在 catch 后 `notify(message, false)` 再 rethrow 或返回；以官方 registry 的持久 toast 为准。
- 不显示「取消隐藏」菜单项（用户明确设置页唯一管理入口）。

### 6.2 设置页入口

- 注册 `settings.section`：
  - `id: 'hidden-workspaces'`，`order: 26`（回收站是 25；26 紧邻其后仍在上部可见），`label: () => t('nav')`。
  - 用 `ctx.slots.inject('settings.section', () => ctx.slots.register(...))`，等待 shell 声明。
- 注册 `settings.section.icon`，同 id；图标可用「文件夹 + 斜杠眼睛」或「眼睛关闭」；尺寸/选中状态由 owner props 传入。
- 可选增强（核心验收后再做）：有隐藏会话处于运行/待处理时，在设置导航图标上显示一个小圆点。需要组件订阅 hiddenStore + `ctx.uiSession.sessionStatus`；不要为此新增侧栏入口。
- 页面上方文案：
  - 标题：隐藏工作区 / Hidden workspaces
  - 说明：隐藏只影响显示，不会归档、移动或删除会话。/ Hiding only affects display. Sessions are not archived, moved, or deleted.
  - 当前隐藏数量 pill。

### 6.3 页面布局

1. 标题 + 数量 + 说明。
2. 搜索框（按标题/路径/id，可选但建议做）。空搜索恢复全量。
3. 批量工具栏：
   - 全选复选框（支持 indeterminate）。
   - 「恢复选中 (N)」。
   - 「删除隐藏记录 (N)」危险按钮，需确认。
   - 「全部恢复」。
   - 「清理失效记录 (N)」仅在有失效项时显示，需确认。
4. 列表（按 hiddenAt 降序）：
   - 复选框。
   - 标题（缺失时显示「工作区已不存在」或 ID）。
   - 路径（省略号 + title 完整路径；缺失时说明）。
   - 元信息：`N 个会话 · 隐藏于 {日期时间}`；可选 `最后活动 {日期}`；有运行/待处理时显示 `运行中 N`、`待处理 N`。
   - 失效徽标：「工作区已不存在」「目录不存在」。
   - 行级「恢复」按钮可作为复选框的补充，但批量是主路径。
5. 空态：图标 + 「没有隐藏的工作区」+ 说明。
6. 加载态：骨架/文字；错误态：错误文案 + 「重试」。
7. 连接状态：SSE 断开时显示「连接中断，正在重连；当前显示最后一次状态」；不要把隐藏状态清空。
8. 页面底部：「清空隐藏记录」危险按钮（需确认；只删除本插件记录，不删除工作区/会话/文件）。

### 6.4 交互语义

- **恢复**：移除隐藏记录。无确认（可逆：再次隐藏即可）。成功后该行消失，工作区回到原位置；toast「已恢复 N 个工作区」。
- **恢复全部**：移除全部记录。无确认；toast 说明数量。
- **删除隐藏记录**：与恢复是同一 Host 操作，但 UI 语义更重。必须二次确认：
  - 中文：「确定删除这 N 条隐藏记录吗？这只会让对应工作区重新显示，不会删除工作区、会话或文件。」
  - 按钮：「删除隐藏记录」/「取消」。
  - 默认焦点在取消；Escape/遮罩取消；确认中禁用重复提交。
- **清理失效记录**：仅清理 `exists=false`（工作区注册不存在）或 `status='missing-dir'` 的记录。需确认；说明会话/目录不会被删除。若无法取得状态（Host 离线/检查中），不允许清理或提示先检查。
- **隐藏动作**：即时发送；成功后行消失 + toast 可撤销。失败则回滚/显示错误。
- **批量失败**：逐项或一次请求；失败项保留选中，页面显示失败清单与「重试」。Host 的 `/remove` 是批量操作，理论上原子（domain 写链），但网络失败时可能结果未知；成功后以 Host 返回快照为准。
- **选中状态**：数据变化后移除已不存在的 id；搜索不影响已选集合（或明确只对可见项全选）。实现时固定一种并测试。

### 6.5 元数据派生

- 标题/路径/会话数/最后活动：从原始 workspace/session 快照派生，随官方列表实时变化（订阅 raw 源）。
- 运行数：原始 session 行的 `running`（`rawSessions.byId[id].running`）或 `useSessionStatus` 的 `running`；两者取一，保持一致。
- 待处理数：`ctx.uiSession.sessionStatus.getSnapshot()` 中 `pendingInteraction !== undefined` 的 hidden 会话数；需要 Client `inject` 加入 `uiSession`、`uiSession.sessionStatus`。
- 目录状态：设置页打开/刷新时调用 Host `/status`，传当前隐藏 id；结果缓存到组件状态。SSE 状态变化时重新请求或只对新 id 请求。
- 失效判定：`!rawWorkspace`（注册缺失）或 Host status `missing-dir`。前者不依赖网络；后者可能「检查中/未知」。
- 格式化：用 `Intl.DateTimeFormat` 或页面 locale；隐藏时间用本地时区；路径按原样显示（可缩写 HOME 仅作显示，title 保留完整路径）。

### 6.6 样式与可访问性

- 只用 `--dsw-alias-*` 设计令牌；不要硬编码浅/深主题色（模态遮罩的 `rgba` 可参照 host）。
- 控件自己写：复选框（`role="checkbox"`/`aria-checked` 或原生 input）、按钮、搜索框、模态、图标。不要 import `@deepseek-ai/dsh-client-ui-primitives` 或其他官方 Client 包。
- 继承 host 字体（`--dsw-font-family` 等）；不要强制字重/字号覆盖整个设置面。
- 键盘：复选框 Space/Enter，按钮 Enter/Space；模态 focus 到取消、Escape 关闭、Tab 不逃出；确认按钮需显式点击。
- 标签：菜单项有图标 + 可读文本；设置页 section 有 `aria-label`/label；图标 `aria-hidden` 当装饰。
- 长标题/路径：`text-overflow: ellipsis`，title 提示完整值；路径用 `title`。
- 空态/加载/错误都要有本地化文案。
- 页面外观在浅色/深色主题下都要检查；与回收站设置页并排比较。
- 样式文件通过 Host GET 路由提供（no-cache），Client 在 `ctx.effect` 中插入 `<link>`，dispose 移除。若路由不可用，核心功能仍应可用（但样式缺失会很难看；优先保证路由注册）。
  - 备选：把 CSS 内联进 client.js 的模板字符串，避免额外路由；二选一即可，但不要两套来源。计划默认 `client.css` 独立文件。

## 7. 里程碑

> 每个里程碑都要在真实 DSH 中安装/重载并验证，再做下一步。小步 Git 提交。
> 先拿到最小可用版本，再做设置页细节和兼容性。

### M0 准备与基线

- [ ] 读 `REQUIREMENTS.md`、`RESEARCH.md`、`PLAN.md`、`AGENTS.md`。
- [ ] `git status`；确认工作区干净；确认 DSH 版本 `0.3.0-rc.2`、profile `desktop`。
- [ ] 用 `cordis_inspect` 确认 Host `workspaceRegistry`/`storageDomain`/`webServer` 与事件 `webserver/index-inject`；Client `slots`/`locale`/`contextMenus`/`workspaces`/`sessions`/`uiSession.sessionStatus`。
- [ ] 记录当前 `workspace.json` 校验信息（目标工作区字段），准备验收对比。
- [ ] 选一个低风险测试工作区（建议专门新建/指定，不要用当前正在使用的默认工作区），并确保测试后可恢复。

**退出条件**：环境事实与版本文档一致，知道安装入口（`plugin_manager` 或 Settings → Plugins）。

### M1 包骨架与安装

- [ ] `package.json`、`cordis.patch.yml`、`index.js`（shim）、`lib/host.js` 空实现、`client.js` 最小 apply、`locale/*`、`icon.svg`。
- [ ] `client.js` 只注册一个占位 `settings.section`（或直接做菜单）以便验证 slot；不要 mock 页面。
- [ ] 通过 `plugin_manager install_bundle` 安装工作区绝对路径；读取 `application`/warnings；若 `restart-required`，请用户重启 Desktop。
- [ ] 用 `cordis_inspect` 确认插件行 active、settings.section 注册、菜单贡献可见；用 `Config.listConfigs` 确认行名。
- [ ] 安装后确认插件卡标题/描述/图标；若无法验证图标视觉，记录未验证并请用户确认。

**退出条件**：插件已安装并激活；设置页出现入口；工作区菜单出现「隐藏工作区」（可先做 no-op/最小 hide）。

### M2 Host 状态、存储、路由

- [ ] 实现 `workspace_hide` domain（zod schema、open、close、记录读取）。
- [ ] 实现 `epoch`/`revision` 快照、`hide`/`remove`、`state`、`status`。
- [ ] 注册路由（auth + CSRF header + owner 校验 + 错误处理）；SSE `/events`（初始快照、心跳、客户端集合、清理）。
- [ ] 实现 `webserver/index-inject` owner global 注入。
- [ ] 写 Host 纯逻辑测试；测试 shape/错误码/失效 id/重复 hide/批量 remove。
- [ ] 安装/重载后确认 `workspace_hide.json` 首次写入与 `workspace.json` 未变。

**退出条件**：Host 可持久化隐藏记录并在重启后读回；路由/SSE 无泄漏；改动后可重新加载。

### M3 Client 投影、菜单、撤销

- [ ] `hiddenStore`（injected state / GET / SSE / 连接状态 / epoch-revision 合并）。
- [ ] `installWorkspaceFilter`（items 过滤、唤醒、dispose、shape check）。
- [ ] `installSessionFilter`（ids/byId 主会话例外、隐藏会话集合、唤醒、dispose）。
- [ ] `sessions.search` 包装（过滤 hidden）。
- [ ] `contextMenus` 菜单项 + icon slot + `notify` 成功/撤销/失败。
- [ ] 最小设置页（列表 + 恢复）先让隐藏状态可见；后续里程碑再完善。
- [ ] 安装/重载并验证：隐藏 A → 侧栏按工作区/树/平铺/搜索/选择器不再出现 A 和其会话；无「未分组」；其他工作区不变；`workspace.json` 未变；重启仍隐藏；多窗口同步；`sessions.list`/`workspaces.list` shape 检查。

**退出条件**：核心隐藏/恢复/撤销成立；没有官方数据写入；主会话例外符合预期。

### M4 设置页完整功能

- [ ] 页面布局、搜索、全选/批量、恢复选中、全部恢复、删除隐藏记录（确认）、清理失效记录。
- [ ] 元数据：标题/路径/会话数/隐藏时间/最后活动/运行/待处理；失效徽标（注册缺失/目录缺失）。
- [ ] 空态/加载/错误/连接状态；失败重试；禁用/进行中状态。
- [ ] 设置 section icon；可选 attention dot。
- [ ] 中英字典、locale 切换；主题 token；键盘/焦点/模态/确认。
- [ ] toast（`contextMenus.notify`）成功/失败；页面内状态提示。
- [ ] 安装后逐项验证 M4 验收。

**退出条件**：设置页与管理流程完整，视觉接近回收站，浅深主题正常。

### M5 跨窗口、持久化、卸载

- [ ] 两个窗口/两个浏览器：A 隐藏，B 在毫秒级更新；恢复/删除同样；同时操作时 Host 状态为准。
- [ ] 重启 Desktop 后隐藏状态保留；首屏不闪出隐藏项（注入生效）。
- [ ] 禁用/卸载插件：所有工作区可见；`workspace_hide.json` 保留；重装后隐藏恢复。
- [ ] 「清空隐藏记录」后重装不恢复；确认框说明后果。
- [ ] Host 插件重载：路由不重复、SSE 重连、domain 关闭/重开、旧事件不串。
- [ ] 测试后恢复用户原状态（不要把用户的真实工作区留在隐藏状态）。

**退出条件**：持久化/多窗口/卸载/重装/清空都通过。

### M6 兼容与边界

- [ ] `dsh-better-sidebar` 0.35.1：会话列表/最近/任务/@ 提及等不出现非主隐藏会话；主视图仍正常；必要时记录已知限制或加过滤。
- [ ] 通知/审批/子代理/后台任务/定时任务：隐藏后仍运行/到达；从通知/审批直接打开隐藏会话仍可用；设置页待处理数反映。
- [ ] 树模式：隐藏父工作区时子工作区按最近可见祖先重新挂靠；隐藏子工作区不影响父和其他子。
- [ ] 空工作区、无会话、仅归档会话、置顶会话、当前空白 New Session、当前会话所在工作区。
- [ ] 外部删除隐藏的工作区注册：失效记录显示；会话回「未分组」（文档化）；清理记录；不崩溃。
- [ ] 目录被删：status `missing-dir`；会话仍隐藏；可清理。
- [ ] 大列表性能：投影缓存，切换隐藏不卡；getSnapshot 不做 O(n²) 扫描。
- [ ] 启动/刷新/插件重载竞态；Host 离线/SSE 断开时的 fail-open/保留最后状态，不锁死界面。
- [ ] 主题/语言/键盘/长标题/空态/错误态。

**退出条件**：验收矩阵除视觉人工项外全部通过；无法实测的项明确标记。

### M7 收尾

- [ ] 子代理做一次 UI/UX review（发现性、主流程、反馈、视觉一致性）；修掉有依据的问题。
- [ ] 运行 `node --test test/*.test.mjs`、`node --check`、JSON schema/manifest 校验。
- [ ] 更新 README/README.zh（功能、安装、已知限制、隐私/数据位置、卸载语义）。
- [ ] 最终验收矩阵逐项打勾；记录未验证项（如视觉需用户确认）。
- [ ] 小步 Git 提交并报告短哈希；不提交 `node_modules`、`.dsh-acl-recovery`、测试临时文件。
- [ ] 用户确认状态恢复（没有遗留隐藏/测试插件状态）。

## 8. 验收测试矩阵

> 这是实现完成前必须逐项核对的清单；与 `REQUIREMENTS.md` 第 5 节合并使用。

| # | 场景 | 预期 | 验证方式 |
|---|---|---|---|
| 1 | 右键工作区 / 点击「⋯」 | 都出现「隐藏工作区」；图标正确；位置在删除工作区之前 | 真实 Desktop；`cordis_inspect` slot |
| 2 | 点击隐藏 | 立即从侧栏按工作区/树/平铺消失；无「未分组」；其他工作区不变 | 真实页面 |
| 3 | 隐藏工作区 A 有运行/待审批会话 | 会话仍运行；状态/通知/审批仍在；设置页显示运行/待处理数；可从通知/审批打开 | 真实页面 + 状态 |
| 4 | 隐藏含当前主会话的工作区 | 主视图继续显示；侧栏/搜索/选择器不出现；离开后不自动回来 | 真实页面 |
| 5 | 隐藏时检查官方数据 | `workspace.json` 中 A 仍在、`sessionIds` 不变、归档/置顶/顺序不变；会话 header/cwd/日志未改 | 文件/代码评审 |
| 6 | 本插件数据文件 | `workspace_hide.json` 只含 id + hiddenAt；无路径/标题/会话 ID | 文件检查 |
| 7 | 侧栏搜索 | 标题/内容/id 都搜不到隐藏工作区或会话 | 真实页面 |
| 8 | 新建会话/首页选择器 | 不出现 A；新建默认不落到 A；「添加工作区」照常 | 真实页面 |
| 9 | @ 候选 / 最近/历史 / better-sidebar | 不出现非主隐藏会话；主会话视图正常 | 真实页面 |
| 10 | 刷新/重启 | 隐藏保持；首屏不闪出；多窗口一致 | 真实页面 |
| 11 | 两个窗口并发 | 隐藏/恢复最终以 Host 为准；无丢失/抖动 | 两窗口 |
| 12 | 设置页列表 | 标题/路径/会话数/隐藏时间/运行/待处理；搜索；空态；加载/错误 | 真实页面 |
| 13 | 恢复/全部恢复 | 记录移除；工作区按原位置/原状态回来；无归档解除等数据操作 | 真实页面 + 文件 |
| 14 | 删除隐藏记录 | 二次确认+后果说明；确认后只移除记录；工作区可见；不删除目录/会话 | 真实页面 + 文件 |
| 15 | 清理失效记录 | 注册缺失/目录缺失显示徽标；可清理；不删目录/会话 | 真实页面 + 文件 |
| 16 | 卸载/重装 | 卸载后全可见；数据文件保留；重装恢复；清空按钮后不恢复 | 真实操作 |
| 17 | 失效记录 | 外部删除 A 注册后：显示失效；会话可能回未分组；清理记录不崩溃 | 真实/受控测试 |
| 18 | 中英/主题/键盘/长文本 | 文案完整；浅深主题可读；键盘可达；省略不溢出 | 真实页面 + 评审 |
| 19 | Host 离线/路由失败 | 不锁死 UI；设置页显示重试；不静默丢失隐藏状态 | 受控断开/评审 |
| 20 | 插件重载/热更新 | 路由/SSE/domain 正确释放重建；无重复路径 | `plugin_manager` + 日志 |

## 9. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| `sessions.list`/`workspaces.list` 的内部形状/私有 `invalidate`/`set` 在 0.3.x 变化 | 过滤/唤醒失效 | 形状自检 + try/catch + fail-open + 运行时日志；安装后 live 验证；把依赖点写进 README |
| `provideRoot` 不能重复/无官方过滤钩子 | 不能干净地过滤 | 采用参考插件验证过的「包装源对象」数据层方案；不覆盖 provideRoot；dispose 精确还原 |
| 过滤 `sessions.list` 影响非显示逻辑（fork 标题去重、onboarding、recent views、better-sidebar） | 边界行为变化 | 主会话例外；逐项审计；测试 better-sidebar；必要时最小范围调整，不修改官方数据 |
| 当前主会话被过滤导致主视图空白 | 严重 | 主会话保留在 byId 但不在 ids；live 测试从通知/审批打开隐藏会话 |
| 只过滤 workspace 导致「未分组」 | 不符合需求 | 同时过滤 sessions；自动化断言无 Ungrouped |
| 第三方 Remote 不可用/需要构建 | 传输方案失败 | 采用 webServer + SSE（回收站同款）；实现前验证 EventSource |
| SSE/EventSource 认证/代理问题 | 多窗口不同步 | `auth:'required'`、同源 Cookie；GET 失败回退轮询；实际 Desktop 验证 |
| 路由/SSE 重载泄漏 | 插件重载后 500/重复路径 | 所有注册挂 `ctx.effect`；SSE 集合清理；测试重载；失败时报明确错误 |
| 热重载 Host 旧模块缓存 | 改了不生效 | 内容哈希 shim；或提醒重启；验证 `set_plugin` 重载 |
| 失效工作区注册删除后的会话 | 会话回未分组 | 明确文档化为设计边界：不存会话 ID；显示并清理失效记录 |
| 页面样式/主题差异 | 视觉不一致 | 只用主题 token；与回收站并排检查；截图/人工确认 |
| 首屏闪出隐藏项 | 体验差 | `webserver/index-inject` 同步注入；实测硬刷新 |
| 用户真实数据被测试影响 | 事故 | 使用专用测试工作区；测试后恢复；绝不提交/删除用户数据 |

## 10. DSH 插件开发与验证工作流

1. **读事实**：先加载 `dsh-doc` 技能；用 `cordis_inspect` 查实时 Service/Event/Slots/Config；版本用 `Runtime.getVersion`。不要凭记忆猜 API。
2. **安装**：在 Desktop profile 中，不运行外部 `dsh plugin --profile desktop add`。用 `plugin_manager` `install_bundle`（target 为工作区绝对路径）或 Settings → Plugins → 安装本地目录。读取 `application`；`restart-required` 时请用户重启；`failed` 时诊断，不要假装成功。
3. **验证**：安装后先看 live 插件行/Config、settings.section/slot 注册、菜单 provider；再在真实页面跑验收。没有浏览器控制时，明确说明视觉未验证，请用户确认，不伪造截图。
4. **热更新**：Host 文件变化后调用 `set_plugin`（enabled:true）重载/重组；Client bundle 变化能否自动到页面取决于 HMR，不要假定；必要时请用户刷新/重启。CSS 路由 no-cache，刷新即可。
5. **测试**：纯逻辑用 `node --test`；Client 用最小 `window.__ModuleLoader__` + fake ctx harness 测试安装/过滤/dispose；Host 用 fake registry/storage 测试；真实 DSH 做集成验收。
6. **UI/UX review**：交付前通过子代理做一次 UX 评审；修掉有依据的问题。
7. **提交**：小步 commit；只提交任务相关文件；不提交 `node_modules`、`.dsh-acl-recovery`、临时测试数据；每次报告短哈希和提交信息。

## 11. 推荐模式（供新会话参考）

### 架构/代码模式

1. **Host 权威 + 客户端派生投影**：唯一持久化状态在 Host；客户端只维护显示投影和缓存，不把 localStorage 当权威。
2. **数据层适配器（Adapter）而非 DOM 过滤**：包装官方快照源，保持数据不变；主会话例外是唯一保留项；dispose 精确还原；shape check + fail-open。
3. **首屏注入 + SSE**：同步首屏状态 + 长连接增量；HTTP 仅做命令/兜底读取。避免轮询和「刷新才生效」。
4. **官方扩展点优先**：`contextMenus`（菜单/Toast）、`settings.section`/`icon`、`storageDomain`、`webServer`、`webserver/index-inject`。不 fork、不替换官方插件。
5. **同一操作的两种 UX 语义**：恢复 = 轻动作；删除隐藏记录 = 同数据操作 + 二次确认 + 强文案。数据层仍只有一个 `remove`。
6. **批量 + revision/epoch**：批量删除只发一次请求；Host 返回权威快照；用 epoch/revision 处理重连和并发。
7. **失效可分、可清理**：不把失效记录混进正常列表；状态（注册缺失 vs 目录缺失）分开显示。
8. **透明限制**：把「主会话例外」「不存会话 ID」「不跨 Host 进程同步」「隐藏不是权限」写进 README 和交付说明。

### 开发节奏模式

- **先最小可用，再补体验**：M1-M3 先让隐藏/恢复跑通并安装，M4 再做设置页细节。不要先做完整 UI 外壳。
- **测试金字塔**：纯逻辑/harness 单元测试 → live slot/inspection → 真实页面验收 → 用户视觉确认。视觉问题不要用 mock HTML 替代。
- **每里程碑一个 commit**；提交信息建议 `feat(plugin): ...` / `fix(plugin): ...` / `docs: ...` / `test: ...`。
- **专用测试工作区**：创建一个空/低风险工作区做隐藏/恢复，验收后恢复；不要用用户正在工作的默认工作区做演示。
- **子代理用法**：主线串行实现；子代理只做独立评审（UX review、最终验收清单核对、代码审计），不要让多个 agent 同时改同一文件。

### 新会话的 Agent 模式建议

- 使用 **Standard** 编码模式按本计划执行（完整工具、文件、shell、plugin_manager、子代理）。不需要 Creator 模式；也不要为了拿工具改 profile。
- 如果界面提供 Plan 模式，可以先用它做一次方案复核，然后切回 Standard 实现；没有就直接 Standard。
- 用 `todo_write` 跟踪 M0-M7；用 `git-checkpoints` 规则小步提交；用 `dsh-doc` 解决任何 DSH API 疑问；用 `plugin_manager` 安装/重载并核对 `application`。

## 12. 新会话启动清单

1. 打开本目录 `E:\DSH_Projects\WorkSpaceHide`，确认 `git status` 干净、当前分支。
2. 读 `REQUIREMENTS.md`（尤其第 7 节）、`RESEARCH.md`、`PLAN.md`、`AGENTS.md`。
3. 用 `cordis_inspect` 重新确认运行版本、profile、相关 Service/Slot/Target；不要直接相信本文档的旧结论。
4. 记录测试基线：目标工作区的 `workspace.json` 字段；确认测试工作区；不要动用户正在使用的默认工作区。
5. 按 M1 → M7 执行；每个里程碑安装并验证后再继续。
6. 结束前：恢复测试状态、运行测试、UX review、更新文档、提交并汇报短哈希；列出未验证项（尤其视觉）。
