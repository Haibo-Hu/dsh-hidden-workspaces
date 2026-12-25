# Project AGENTS.md — dsh-hidden-workspaces

本文件是**实现本插件的新会话**的项目级规则。用户级规则仍然适用；更具体的以本文件为准。

## 先读什么

按顺序读：

1. `REQUIREMENTS.md`（尤其第 7 节「本轮澄清结论」）
2. `RESEARCH.md`
3. `PLAN.md`
4. 本文件

涉及 DSH API、插件安装、slot、manifest、图标、详情页等事实时，先加载 `dsh-doc` 技能，并用 `cordis_inspect` 查**当前运行安装**。不要凭记忆猜 API。

## 项目事实

- 工作区：`E:\DSH_Projects\WorkSpaceHide`
- 包名：`dsh-hidden-workspaces`
- 目标 DSH：`0.3.0-rc.2`，`engines.dsh: "^0.3.0-rc.2"`
- Profile：`desktop`，Desktop 优先，Web 尽量兼容
- Profile 目录：`C:\Users\huhaibo\.dsh\profiles\desktop`
- DSH 安装目录：`E:\DeepSeek Harness\resources\app.asar\dsh`
- 当前 GUI：`http://127.0.0.1:8062`
- 官方存储：`C:\Users\huhaibo\.dsh\storages\workspace.json`（**不要改写**）
- 本插件存储：`C:\Users\huhaibo\.dsh\storages\workspace_hide.json`（domain `workspace_hide` v1）
- 已安装参考：`dsh-session-recycle-bin` 0.5.0（UI/交互与 webServer 路由参考）、`dsh-better-sidebar` 0.35.1（必须一起实测）
- Node：`node` 可用（当前 v24.12.0）；`pnpm`、`npm`、`git` 可用

## 绝对底线

1. **纯显示层**：不调用官方归档、删除工作区、置顶/排序、改会话 header/cwd/日志。只写本插件自己的隐藏记录。
2. **不存路径/标题/会话 ID**：每条记录只存 `{ hiddenAt }`，键是 workspaceId。
3. **不修改 profile 的 `package.json` / `cordis.patch.yml`**；用 `plugin_manager` 或 Settings → Plugins 安装/重载。
4. **不复制、不 fork、不替换**官方插件；用官方 slot/contextMenu/storageDomain/webServer/webserver index-inject。
5. **不做 DOM 过滤主逻辑**；使用数据层源对象包装。主会话例外必须保留（当前打开的隐藏会话只在 `byId`，不在 `ids`）。
6. **隐藏不是权限/安全边界**；本期不做密码、加密、API 拦截。
7. **不要用真实工作区做破坏性测试**；用专用测试工作区，验收后恢复。测试中不要把用户当前默认工作区留在隐藏状态。
8. **不提交** `node_modules`、`.dsh-acl-recovery`、临时测试数据、密钥、日志。
9. 不要把「仅安装成功」当作视觉成功；视觉需要真实页面/用户确认。

## 安装与验证

- Desktop profile 不接受外部 `dsh plugin --profile desktop add`（会拒绝）；使用 `plugin_manager install_bundle`（target 为工作区绝对路径）或 Settings → Plugins → 安装本地目录。
- 读取 `install_bundle` 的 `application` / `warnings`：`applied` 才算 live；`restart-required` 请用户重启；`failed` 先诊断。
- 安装/重载后用 `cordis_inspect` 确认 live Plugin Config、Slots、`settings.section`、`contextMenus` 注册；不要用 `list_plugins` 作为验证。
- 修改 Host 文件后，优先 `plugin_manager set_plugin`（enabled:true）重组；若旧模块疑似被 ESM 缓存，采用内容哈希 shim 或请用户重启。
- 修改 client.js 后不一定自动到页面；先检查 live slot，再请用户刷新/重启，不要假定 HMR 已生效。
- 每个里程碑都要安装/重载并验证。没有浏览器控制时，报告「视觉未验证」，请用户确认，不要伪造截图或 mock 页面。
- 交付前按 `dsh-doc` 的验证要求，用子代理做一次 UI/UX 评审；修掉有依据的问题。

## 构建与测试

- 纯 JS，无构建步骤。
- 测试：`node --test test/*.test.mjs`
- 语法：`node --check index.js`、`node --check lib/host.js`、`node --check client.js`
- 检查 JSON：`node -e "JSON.parse(require('fs').readFileSync('package.json','utf8'))"`（或等价命令）
- Client 测试可仿 `@yupaoa/dsh-workspace-hide` / `dsh-session-recycle-bin` 的 Node harness：用 `window.__ModuleLoader__` 桩加载 `client.js`，用 fake ctx 测安装/过滤/dispose。
- 不要安装额外测试框架；用 Node 内置 test runner。
- 测试结束后恢复用户状态（隐藏记录、测试工作区、临时文件）。

## Git 检查点

- 开始前 `git status` / 当前分支；仓库已有 `.git`，不要重新初始化。
- 小步提交，只提交本任务相关文件；提交信息用 `feat:` / `fix:` / `test:` / `docs:` / `chore:` 前缀。
- 不使用 `git reset --hard`、`git clean -fd` 等丢弃用户改动的命令；不推送、不强推、不改写历史。
- 每次提交后报告短哈希和提交信息。
- 需要完整流程时可加载 `git-checkpoints` 技能。

## 数据与边界（必须写进 README）

- 隐藏只影响显示；不保证保密/权限。
- 主会话例外：当前主视图打开的隐藏会话仍显示在主视图；它不出现在侧栏/搜索/选择器；离开后只能从通知/审批或设置页恢复进入。
- 工作区注册被本插件以外的方式删除时，其会话会失去归属回到「未分组」；本插件只显示并清理失效记录，不存会话 ID 去继续隐藏。
- 卸载不删除记录；重装恢复；「清空隐藏记录」只清理本插件数据。
- 多窗口/多浏览器通过同一 Host 的 SSE 同步；不同 Host 进程不实时同步（storage-domain 的限制）。
- 选择器/搜索/近期列表依赖官方 Client 内部快照源（非公开过滤钩子）；升级 DSH 时要重新跑验收，形状不符时 fail-open。

## 环境说明

- 工作区曾因 Windows 文件权限导致 DSH 沙箱无法 grantWrite；已用 `diagnose-windows-sandbox-acl` 修复（在 `E:\DSH_Projects\WorkSpaceHide` 增加当前用户完全控制）。`.dsh-acl-recovery/` 保存恢复脚本与报告，已被 `.gitignore` 忽略；它不是项目源码。
- 如后续再次出现 `windows-acl ... grantWrite`，先加载 `diagnose-windows-sandbox-acl`，不要手工改 ACL。
