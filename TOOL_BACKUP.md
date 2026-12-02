# TOOL_BACKUP

## 归档范围

本文件说明 `two-day-maker-camp` 备份分支中 `tools/` 的可移植调用边界。这里归档的是课件配套的离线辅助工具源码和安全自测 fixture；课件页面、课件数据、正式交付文件和浏览器验收结果不在本次工具归档范围内。

本次保留的源码与 fixture：

- `tools/revision-packaging/build_teaching_docx.py`
- `tools/revision-packaging/selftest_teaching_docx.py`
- `tools/revision-packaging/fixtures/teaching-smoke.md`
- `tools/html_qa/cdp-qa.mjs`
- `tools/html_qa/selftest.mjs`
- `tools/html_qa/fixtures/smoke.html`
- `tools/html_qa/fixtures/selftest-checks.mjs`
- `tools/html_qa/fixtures/throw-checks.mjs`
- `tools/deployment/online-smoke.mjs`

`html_qa/selftest.mjs` 实际导入的 `cdp-qa.mjs` 和三个 fixture 均随档保留；未被该自测导入的课程遍历模块、报告、截图和整目录结果没有复制。原工具 README 未复制，因为其中含机器专属绝对路径且状态说明已过时。

## 可移植调用

以下命令均以备份仓库根目录为当前目录。命令中的 `python` 需要可用的 Python 3 和 `python-docx`；`node` 需要可用的 Node 运行时。

### Markdown 转可编辑 DOCX

```powershell
python tools/revision-packaging/build_teaching_docx.py `
  --input <approved-plan.md> `
  --output tools/revision-packaging/<new-name>.docx
```

输入必须是已有的 UTF-8 `.md` 或 `.markdown` 文件。输出必须是 `tools/revision-packaging/` 内尚不存在的 `.docx`；脚本不会覆盖已有输出，也不会抓取链接或图片。输出 DOCX 是验证产生物，不属于源码归档，已由 `tools/.gitignore` 排除。

### Word 工具离线自测

```powershell
python tools/revision-packaging/selftest_teaching_docx.py
```

自测只使用 `fixtures/teaching-smoke.md`，检查原生中文标题、列表、表格、行内格式、错误路径和重开校验。它会在 `tools/revision-packaging/selftest-results/` 生成临时报告、DOCX 和篡改样例；这些结果不代表真实教案已完成，也不包含视觉分页检查，且已被忽略。

### 本地 HTML QA 工具自测

```powershell
node tools/html_qa/selftest.mjs
```

该自测使用 `fixtures/smoke.html`、`fixtures/selftest-checks.mjs` 和 `fixtures/throw-checks.mjs`，需要本机可启动的 Chrome 或 Edge，以及提供全局 `WebSocket` 的 Node 运行时。它只覆盖工具 fixture：干净 fixture、受控错误捕获、网络阻断、交互、截图尺寸和自有浏览器清理。它不等价于最终课件验收。

直接运行 QA CLI 时，入口必须是绝对本地 HTML 路径，输出目录必须位于 `tools/html_qa/` 内；可选 checks 模块也必须是绝对路径。工具只使用 `file://` 导航并阻断 HTTP、HTTPS、WS、WSS 和 FTP 请求：

```powershell
node tools/html_qa/cdp-qa.mjs <absolute-entry.html> tools/html_qa/<run-dir> `
  --checks <absolute-checks.mjs>
```

### 线上冒烟工具

```powershell
node tools/deployment/online-smoke.mjs `
  https://<same-origin-site>/ `
  tools/deployment/online-smoke/<run-dir>
```

该命令需要 Node 22+ 的原生 `fetch`/`WebSocket` 和已安装的 Chrome；可用 `--browser <absolute-chrome.exe>` 指定浏览器。目标必须是无凭据的 HTTPS URL，工具只允许目标 origin 的 HTTPS 资源和同源 HTTPS 重定向，输出目录必须位于 `tools/deployment/online-smoke/` 内。它不启动服务器、不等待部署、不访问课程外部来源链接；线上命令产生的 PNG、报告和临时 profile 都是运行产物，已被忽略。

## 生成物和敏感内容边界

归档不包含 `.docx`、`.pdf`、`.png`、失败样例输出、`.profiles/`、截图目录、`selftest-results/`、`qa-port-fix-*` 大日志、真实会话或线上报告。`tools/.gitignore` 继续拦截这些工具运行产物；自测可以在备份工作树内运行，但不应把结果加入提交。

脚本仍按源码中的相对目录约束写入各自工具目录。不要把输出目录改到工具目录之外，也不要把真实站点凭据、浏览器 profile 或会话文件作为 fixture。

## 历史验证边界

以下是原始报告或既有记录的历史结果，只用于说明工具边界，不作为本轮全部重测结论：

- **2026-12-02，revision-packaging：** 41 项自测断言通过；中文原生标题、列表、表格和错误路径检查通过。视觉分页未核验。
- **2026-12-02，html_qa：** 工具 fixture 基线及端口修复后的自测各记录 54 项通过。结果只覆盖工具 fixture；没有专门的持久化锁错误注入报告。
- **2026-12-01，online-smoke：** 语法检查通过。既有真实站点运行曾得到 HTTP 200，但两个视口加载超时，结果为 `findings`、退出码 1；这不能写成线上验收通过。

线上工具本轮不执行真实站点或浏览器验收；需要线上结论时，应以当次运行产生的报告为准。
