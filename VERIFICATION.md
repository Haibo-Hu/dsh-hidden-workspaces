# 验收记录：dsh-hidden-workspaces

> 目标环境：DSH `0.3.0-rc.2`，Desktop profile `desktop`，`dsh-better-sidebar` `0.35.1`，`dsh-session-recycle-bin` `0.5.0`。
> 日期：2026-12-25。以下只记录实际做过的检查；未验证项明确列出。

## 1. 自动化检查

执行：

```powershell
node --check index.js
node --check lib/host.js
node --check client.js
node --test --test-isolation=none test/host.test.mjs test/client.test.mjs
```

结果：语法检查通过；18 项测试全部通过（Host 11 项 + Client 7 项）。测试覆盖：

- Host：domain spec、快照排序、只存 `{ hiddenAt }`、幂等 hide、批量/缺失 key remove、owner/CSRF/错误码/405、`/status` 的 ok/missing-dir/unknown/missing、SSE 首帧/广播/心跳/关闭、dispose 释放路由与监听、存储失败不更新内存、apply 注册路由和 CSS。
- Client：注入快照即时过滤、主会话只留 `byId` 不留 `ids`、`sessions.list.set(<raw shallow clone>)` 唤醒且无循环、SSE revision/epoch 合并、dispose 精确还原并重新显示、shape mismatch fail-open、`invalidate`/`set` 不可用时的 listeners 回退。

## 2. RESEARCH.md 第 7 节 8 个假设

| # | 假设 | 状态 | 证据 |
|---|---|---|---|
| 1 | Desktop 下 `EventSource` 能连上 exact 路由；SSE 刷新与关闭不泄漏 | 已验证（同页 live；多窗口另列） | 真实 Desktop 设置页未出现“连接中断”，隐藏/恢复后同页状态即时更新；Host 单测覆盖首帧、广播、25s 心跳定时、`req/res close` 清理、dispose 关闭全部连接。 |
| 2 | `sessions.list.set(<raw 浅拷贝>)` 触发已订阅组件刷新且不循环 | 已验证 | Client harness 断言 `set()` 收到原始 `ids`/`byId` 的浅拷贝，订阅者收到通知，后续读取不继续调用 `set()`；真实 Desktop 隐藏/恢复后侧栏会话行与主视图立即变化，无需刷新。 |
| 3 | `workspaces.list.invalidate()` 在 0.3.0-rc.2 可调用；否则 listeners | 已验证 | 真实对象上隐藏/恢复后工作区行即时更新；Client harness 验证优先 `invalidate()`，并单独验证无 `invalidate` 时 listeners 回退。 |
| 4 | 主会话只留 `byId`、不留 `ids`，主视图正常且无“未分组” | 已验证 | 在专用 `.acceptance-workspace` 中新建并选中当前空白会话后隐藏该工作区：主视图仍显示会话/空白页，侧栏该工作区及会话消失，截图与可访问性树均未出现“未分组”；切换到可见会话后隐藏会话不再回来。Client 单测同时断言搜索仍过滤主会话。 |
| 5 | `better-sidebar` 列表/任务/最近/会话切换符合“全部屏蔽”，主会话仍显示 | 部分验证 | `better-sidebar 0.35.1` 下真实侧栏工作区/会话列表隐藏、主视图保持、切到其他会话均验证；隐藏当前活跃的 `WorkSpaceHide` 时，右侧 Tasks 面板继续正常工作并显示当前主代理及其运行中的子代理任务树。当前主会话的 Tasks 树仍可见，属于已记录的主视图/内部 `projectionsBySession` 兼容性限制。未对最近视图、@ 会话候选或隐藏的非主独立会话做端到端验证。 |
| 6 | 安装/重装时路由、SSE、domain 正确释放重建，无重复泄漏 | 已验证（禁用/启用；完整退出重装另列） | 多次 `set_plugin(false)`/`set_plugin(true)`：禁用后工作区重新可见且 `workspace_hide.json` 保留，启用后恢复隐藏；设置页/路由继续工作，无重复路由失败；Host 单测验证 dispose 注销 6 条路由、关闭 SSE、domain 只关闭一次且可重新 install。 |
| 7 | `webserver/index-inject` 首屏注入生效，刷新不闪出隐藏项 | 部分验证 | Host 单测验证 owner 才注入、非 owner 不注入且读取实时快照；Client 单测验证注入快照在 `apply` 同步安装过滤。未在真实 Desktop 用非空隐藏名单做硬刷新并逐帧确认无闪烁。 |
| 8 | 隐藏/恢复不改 `workspace.json` 中目标字段；插件文件只含 workspaceId 与 hiddenAt | 已验证 | 多次以隐藏前快照做结构化 diff：`workspace.json` diff count 为 0（目标工作区、`sessionIds`、`archivedSessionIds`、`pinnedSessionIds`、顺序均未变）；`workspace_hide.json` 仅含目标 workspaceId 与 `hiddenAt`。注：验收期间用户自身操作（新会话/归档）曾独立改动官方存储，均在操作前后快照中区分。 |

## 3. 设置页与边界实机检查

已在真实 Desktop 页面检查（截图见本地验收记录）：

- 工作区右键菜单出现“隐藏工作区”，位于“归档所有会话”之后、“删除工作区”之前，带图标和分隔线；点击后出现“已隐藏工作区「…」撤销”Toast。
- 隐藏后工作区与当前空白会话从侧栏消失，主视图保留，无“未分组”。
- 设置 → 隐藏工作区：标题/说明/数量、搜索框、重新检查、全选当前列表、恢复选中/删除隐藏记录/全部恢复、行复选框、恢复按钮、清空隐藏记录、底部提示均正常渲染，深色主题 token 可读。
- 搜索无匹配显示“没有匹配的隐藏工作区”，已选集合保留。
- 全选后恢复选中 2 项：隐藏存储变空，Toast “已恢复 2 个工作区”，官方 `workspace.json` 与操作前一致。
- 删除隐藏记录：打开确认框，默认焦点在“取消”；Escape 可取消；确认后只移除插件记录，Toast “已删除 1 条隐藏记录”，官方存储未变。
- 清空隐藏记录：二次确认文案明确说明不删除工作区/会话/目录/日志，确认后插件记录为空。
- 外部删除工作区注册：插件记录变为失效，设置页显示“工作区已不存在”徽标、ID、失效计数和“清理失效记录 (1)”；确认清理后记录移除，官方会话/目录未被插件删除。
- 目录被删除：隐藏记录显示“目录不存在”徽标，可清理；记录清理前工作区与会话仍保持隐藏。
- 禁用/启用：禁用后隐藏工作区重新出现，记录文件保留；重新启用后再次隐藏。
- 活跃会话：隐藏当前正在运行的 `WorkSpaceHide` 时，设置页行显示 `6 个会话`、`运行中 1`、隐藏时间和最后活动；主视图与右侧 Tasks 面板保持可用；恢复后工作区与会话原样返回，隐藏前后官方 `workspace.json` 结构化 diff 为 0。
- 插件 bundle `install_bundle` 返回 `application: applied`；`cordis_inspect` 确认 `settings.section` 与 `settings.section.icon` 注册 active，`contextMenu.icon` 有 `hidden-workspaces.hide`。
- 验收清理：`.acceptance-workspace` 与 `.acceptance-workspace-2` 的官方注册、临时目录均已删除；`workspace_hide.json` 的 `hidden` 表为空；当前隐藏名单为空，用户默认工作区未被隐藏。

## 4. 未完成/未验证项

- 多窗口/两个浏览器同时连接同一 Host 的实时同步：当前只验证了同一 Desktop 页面与 SSE 路由连接；未启动第二个已认证客户端实测。
- Desktop 完整退出重启（非插件禁用/启用）且隐藏名单非空时的恢复：存储文件与 domain 读回有单测，真实完整重启留待用户空闲时复验。
- 硬刷新首屏不闪烁的逐帧视觉确认。
- 浅色主题、英文界面、键盘 Tab 焦点环的完整视觉走查；深色中文界面已截图确认，Escape/默认焦点已用可访问性树确认。
- 待处理（pending interaction）计数的实机验证：运行中计数已用当前活跃会话验证，待处理计数字段与 `uiSession.sessionStatus` 读取已实现，但未构造待审批/待回答会话做 UI 实测。
- `better-sidebar` 的最近视图、@ 候选在隐藏工作区含活跃子代理/多会话时的端到端验证；当前主会话的 Tasks 树在隐藏后仍可见，已作为限制记录。依赖内部快照的已知升级风险已写入 README。
- 插件管理页卡片标题/描述/图标渲染的独立视觉确认（资源与导出已检查，设置导航图标已见）。
- 验收用 `.acceptance-workspace` 与 `.acceptance-workspace-2` 的官方注册、目录和隐藏记录均已清理。
