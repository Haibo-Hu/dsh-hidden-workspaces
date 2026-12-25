# dsh-hidden-workspaces

在 DeepSeek Harness 中从导航里隐藏工作区，不归档、不移动、不重命名、不删除任何数据。这是面向 DSH `0.3.0-rc.2` 的纯显示层插件，Desktop 优先，同时尽量兼容 Web。

## 功能

- **隐藏工作区**：在工作区行右键菜单或「⋯」菜单中选择「隐藏工作区」。工作区行和它名下的会话一起从侧栏各视图、侧栏搜索、工作区选择器以及其他读取官方 Client 快照的导航入口消失。
- **纯显示投影**：插件不调用归档、删除、重排 API，不改写官方工作区存储，也不写会话 header、日志或项目目录。它只在自己的存储域里保存隐藏工作区 ID 与隐藏时间。
- **主会话例外**：当前主视图打开的会话如果属于隐藏工作区，主视图继续正常工作。该会话仍保留在 `sessions.list.byId`，但不在 `sessions.list.ids`、搜索、选择器和导航列表中。离开主视图后它也会从 `byId` 移除；之后只能从通知/审批入口重新打开，或在设置页恢复所在工作区。
- **设置 → 隐藏工作区**：列出隐藏工作区的标题、路径、会话数、隐藏时间、最后活动、运行/待处理数。支持搜索、全选当前列表、恢复选中、全部恢复、删除隐藏记录（二次确认）、清理失效记录、清空隐藏记录。
- **失效记录**：如果隐藏工作区注册被本插件以外的方式删除，记录会显示为失效并可清理。失去归属的会话可能回到「未分组」；本插件不会额外保存会话 ID 来继续隐藏它们。
- **实时同步**：Host 提供小型 HTTP API 与 SSE 流。连接同一 Host 进程的多个窗口/浏览器实时同步；不同 Host 进程之间不实时同步（storage-domain 的限制）。
- **主题与语言**：样式只使用 DSH 主题 token；界面文案和日期跟随当前 DSH 语言，提供中英双语。

## 安装

### 从 GitHub 安装（推荐）

在 DSH 的「设置 → 插件 → 添加插件」中输入仓库地址：

```text
https://github.com/Haibo-Hu/dsh-hidden-workspaces
```

或使用 `plugin_manager` 的 `install_bundle`，目标为该 GitHub 地址。

### 从本地目录安装

在「设置 → 插件 → 添加插件」中选择本工作区目录，或使用 `plugin_manager` 的 `install_bundle`，目标为当前绝对路径。

本地开发安装依赖：

```powershell
pnpm install --prod
```

`zod` 已在 `package.json` 中声明，是唯一运行时依赖。

## 使用

1. 在侧栏工作区行右键，或打开该行的「⋯」菜单，选择「隐藏工作区」。
2. 工作区及其会话从导航中消失；Toast 提供「撤销」。
3. 打开「设置 → 隐藏工作区」可搜索、恢复或清理隐藏记录。

### 「删除隐藏记录」与「恢复」的区别

「恢复」移除隐藏记录。「删除隐藏记录」在 Host 上执行同样的移除操作，但使用更重的二次确认与文案，避免被误解为删除工作区。它不会删除 DSH 工作区注册、会话、目录或日志。「清空隐藏记录」移除本插件拥有的全部记录，同样不触碰 DSH 数据。

## 数据与边界

- 隐藏状态保存在 `workspace_hide` v1 存储域，标准 DSH home 下位于：
  - Windows：`%USERPROFILE%\.dsh\storages\workspace_hide.json`
  - 通用：`$DSH_HOME/storages/workspace_hide.json`
- 每条记录以 workspaceId 为键，值只有 `{ "hiddenAt": <毫秒时间戳> }`；不保存路径、标题或会话 ID。
- **隐藏不是安全边界**：不加密、不做密码门、不拦截 API，也不阻止 Host、会话日志或其他工具读取数据；它只改变 Client 的显示投影。
- **卸载/禁用语义**：卸载或禁用插件后代码不再执行，所有工作区重新可见；隐藏记录文件有意保留。重装或重新启用后恢复原隐藏名单。若不想保留名单，请在卸载前使用「清空隐藏记录」。
- **主会话例外**：见上文。当前主视图打开的隐藏会话仍可在主视图使用，但不出现在侧栏/搜索/选择器/历史列表。
- **外部删除工作区注册**：若工作区注册被本插件以外的方式移除，其会话可能回到「未分组」。本插件不保存会话 ID 继续隐藏，只显示并清理失效记录。
- **兼容性说明**：侧栏/搜索/选择器过滤依赖官方 Client 内部快照源，以及 `sessions.list.set(<原始快照浅拷贝>)` 唤醒订阅者。这些不是公开过滤钩子，只按 0.3.0-rc.2 的当前形状适配。升级 DSH 后请重新跑验收；若形状不符，插件会输出以 `dsh-hidden-workspaces:` 开头的警告并保持界面可见（fail-open）。
- **第三方侧栏**：已与 `dsh-better-sidebar` `0.35.1` 一起验证其工作区列表与主视图流程。当前主会话属于隐藏工作区时，better-sidebar 的 Tasks 面板仍会显示该主会话自己的任务树（包括运行中的子代理），因为它读取 `projectionsBySession`；侧栏列表仍隐藏非主会话。依赖同一内部快照的复杂第三方视图在升级后应重新检查。

## 结构

- `index.js`：Host 加载 shim；按内容哈希动态导入 `lib/host.js`，便于同进程重载时拿到最新 Host 代码。
- `lib/host.js`：`workspace_hide` 域、状态快照（epoch/revision）、HTTP 路由、SSE、仅 owner 的首屏注入，以及卸载清理。
- `client.js`：浏览器半边（`window.__ModuleLoader__`）、隐藏状态 store、工作区/会话投影包装、搜索过滤、工作区菜单、撤销 Toast 与设置页。
- `client.css`：设置页和确认对话框的主题 token 样式。
- `test/`：Node 内置测试，覆盖 Host 路由/存储/SSE 与 Client harness（投影、主会话例外、唤醒、释放、fail-open）。

## 开发与测试

```powershell
node --check index.js
node --check lib/host.js
node --check client.js
node --test test/*.test.mjs
```

如果 Windows 沙箱阻止 Node 测试运行器派生隔离子进程，可改用：

```powershell
node --test --test-isolation=none test/*.test.mjs
```

英文说明见 [README.md](README.md)。
