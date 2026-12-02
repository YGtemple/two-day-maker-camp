#!/usr/bin/env node
// Node built-ins only. Chrome/Edge are started with an owned, temporary profile.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { access, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const QA_ROOT = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_VIEWPORTS = Object.freeze([
  Object.freeze({ width: 1366, height: 768 }),
  Object.freeze({ width: 1920, height: 1080 }),
]);
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const DEFAULT_BROWSERS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const BLOCKED_URLS = ['http://*', 'https://*', 'ws://*', 'wss://*', 'ftp://*'];
const isNetworkUrl = url => /^(https?|wss?|ftp):/i.test(url ?? '');
const errorInfo = error => ({ name: error.name ?? 'Error', message: error.message ?? String(error) });
const safeLabel = value => String(value).replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 80) || 'capture';

function assertInside(root, target) {
  const relative = path.relative(root, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Write path must stay inside html_qa: ${target}`);
  }
}

// Resolve existing ancestors before mkdir so a junction cannot redirect writes.
export async function ensureOutputDir(directory) {
  const target = path.resolve(directory);
  assertInside(QA_ROOT, target);
  const rootReal = await realpath(QA_ROOT);
  let ancestor = target;
  for (;;) {
    try {
      assertInside(rootReal, await realpath(ancestor));
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(ancestor);
      if (parent === ancestor) throw error;
      ancestor = parent;
    }
  }
  await mkdir(target, { recursive: true });
  assertInside(rootReal, await realpath(target));
  return target;
}

export class CdpClient extends EventEmitter {
  constructor(socket, timeoutMs) {
    super();
    this.socket = socket;
    this.timeoutMs = timeoutMs;
    this.nextId = 0;
    this.pending = new Map();
    socket.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.id !== undefined) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
        else pending.resolve(message.result ?? {});
      } else {
        this.emit('protocolEvent', message);
      }
    });
    socket.addEventListener('close', () => this.rejectPending('CDP WebSocket closed'));
    socket.addEventListener('error', () => this.rejectPending('CDP WebSocket error'));
  }

  static async connect(url, timeoutMs = 15000) {
    if (typeof WebSocket !== 'function') throw new Error('Node with built-in global WebSocket is required (tested with Node 24).');
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        socket.close();
        reject(new Error('CDP WebSocket connection timed out'));
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        socket.removeEventListener('open', opened);
        socket.removeEventListener('error', failed);
      };
      const opened = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error('CDP WebSocket connection failed')); };
      socket.addEventListener('open', opened);
      socket.addEventListener('error', failed);
    });
    return new CdpClient(socket, timeoutMs);
  }

  send(method, params = {}, sessionId, timeoutMs = this.timeoutMs) {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error(`CDP is not connected: ${method}`));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  rejectPending(message) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(`${message}: ${pending.method}`));
    }
    this.pending.clear();
  }

  close() {
    this.rejectPending('CDP client disposed');
    this.socket.close();
  }
}

export async function evaluate(cdp, sessionId, expressionOrFunction, options = {}) {
  const expression = typeof expressionOrFunction === 'function'
    ? `(${expressionOrFunction.toString()})()` : String(expressionOrFunction);
  const response = await cdp.send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, ...options,
  }, sessionId);
  if (response.exceptionDetails) {
    const detail = response.exceptionDetails;
    throw new Error(detail.exception?.description ?? detail.text ?? 'Runtime.evaluate failed');
  }
  const remote = response.result ?? {};
  if (Object.hasOwn(remote, 'value')) return remote.value;
  if (remote.type === 'undefined') return undefined;
  if (remote.unserializableValue !== undefined) return { unserializableValue: remote.unserializableValue };
  if (remote.objectId) throw new Error('Evaluation result is not serializable; return a plain JSON value.');
  return null;
}

async function pickBrowser(requested) {
  for (const candidate of requested ? [requested] : DEFAULT_BROWSERS) {
    if (!path.isAbsolute(candidate)) throw new Error('Browser executable must be an absolute path.');
    try { await access(candidate); return candidate; } catch { /* try next installed browser */ }
  }
  throw new Error('No Chrome/Edge executable found; use --browser with an installed executable.');
}

export async function waitForActivePort(profile, childState, timeoutMs, { readFile: readPortFile = readFile, now = Date.now, sleep: pause = sleep } = {}) {
  const deadline = now() + timeoutMs;
  const activePortFile = path.join(profile, 'DevToolsActivePort');
  let lastReadError;
  while (now() < deadline) {
    if (childState.error) throw childState.error;
    if (childState.exited) throw new Error(`Browser exited before CDP was ready (exit ${childState.code}).`);
    try {
      const [portText, endpoint] = (await readPortFile(activePortFile, 'utf8')).trim().split(/\r?\n/);
      const port = Number(portText);
      if (Number.isInteger(port) && port > 0 && port <= 65535 && endpoint?.startsWith('/devtools/browser/')) {
        return { port, url: `ws://127.0.0.1:${port}${endpoint}` };
      }
    } catch (error) {
      // Chrome can briefly lock this file while publishing its dynamic port on Windows.
      if (!['ENOENT', 'EBUSY', 'EPERM'].includes(error.code)) throw error;
      lastReadError = error;
    }
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await pause(Math.min(50, remaining));
  }
  const detail = lastReadError ? `; last read error: ${lastReadError.code}: ${lastReadError.message}` : '';
  throw new Error(`Timed out waiting for ${activePortFile}${detail}`, { cause: lastReadError });
}

async function waitForExit(state, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (!state.exited && Date.now() < deadline) await sleep(50);
  return state.exited;
}

function remoteValue(remote) {
  if (Object.hasOwn(remote, 'value')) return remote.value;
  return remote.unserializableValue ?? remote.description ?? remote.type;
}

function attachTelemetry(cdp, sessionId, result) {
  const requests = new Map();
  const externalRequests = new Map();
  const onEvent = event => {
    if (event.sessionId !== sessionId) return;
    const p = event.params ?? {};
    if (event.method === 'Runtime.consoleAPICalled') {
      result.console.push({ level: p.type, text: (p.args ?? []).map(remoteValue).map(value => typeof value === 'string' ? value : JSON.stringify(value)).join(' '), timestamp: p.timestamp });
    } else if (event.method === 'Runtime.exceptionThrown') {
      const detail = p.exceptionDetails ?? {};
      result.pageExceptions.push({ text: detail.exception?.description ?? detail.text, url: detail.url ?? detail.stackTrace?.callFrames?.[0]?.url ?? '', line: (detail.lineNumber ?? 0) + 1, column: (detail.columnNumber ?? 0) + 1 });
    } else if (event.method === 'Log.entryAdded') {
      const entry = p.entry;
      if (entry) result.browserLog.push({ level: entry.level, source: entry.source, text: entry.text, url: entry.url ?? '' });
    } else if (event.method === 'Network.requestWillBeSent') {
      const request = { url: p.request.url, type: p.type ?? 'Other' };
      requests.set(p.requestId, request);
      result.network.requestCount += 1;
      if (isNetworkUrl(request.url)) externalRequests.set(`${request.type}|${request.url}`, request);
    } else if (event.method === 'Network.loadingFailed') {
      const request = requests.get(p.requestId) ?? {};
      result.network.failures.push({ ...request, type: p.type ?? request.type, errorText: p.errorText, blockedReason: p.blockedReason ?? null, canceled: p.canceled ?? false });
    } else if (event.method === 'Network.responseReceived' && p.response.status >= 400) {
      result.network.httpErrors.push({ url: p.response.url, type: p.type, status: p.response.status });
    } else if (event.method === 'Page.javascriptDialogOpening') {
      result.dialogs.push({ type: p.type, message: p.message, url: p.url });
      // Prevent an alert/confirm from hanging a headless test. Log this intervention.
      cdp.send('Page.handleJavaScriptDialog', { accept: false }, sessionId).catch(error => result.browserLog.push({ level: 'error', source: 'qa', text: error.message }));
    }
  };
  cdp.on('protocolEvent', onEvent);
  return () => {
    result.network.externalRequests = [...externalRequests.values()];
    cdp.off('protocolEvent', onEvent);
  };
}

// Executed inside the inspected page; must not close over Node variables.
function inspectDocument() {
  const short = value => String(value ?? '').slice(0, 1600);
  const absolute = value => { try { return new URL(value, document.baseURI).href; } catch { return short(value); } };
  const isNetwork = value => /^(https?|wss?|ftp):/i.test(value);
  const external = new Map();
  const addExternal = (kind, value, source) => {
    if (!value) return;
    const url = absolute(value);
    if (!isNetwork(url)) return;
    const key = `${kind}|${url}`;
    const existing = external.get(key);
    if (existing) { if (!existing.sources.includes(source)) existing.sources.push(source); }
    else external.set(key, { kind, url: short(url), sources: [source] });
  };
  const addSrcset = (value, source) => {
    // Direct network candidates are recorded even when the browser selected another candidate.
    for (const match of String(value ?? '').matchAll(/(?:https?:)?\/\/[^\s,"'<>]+/gi)) addExternal('image', match[0], source);
  };
  const images = [...document.images].map((image, index) => {
    const rect = image.getBoundingClientRect();
    const style = getComputedStyle(image);
    const hasSource = !!(image.currentSrc || image.getAttribute('src') || image.getAttribute('srcset'));
    const status = !hasSource ? 'empty' : !image.complete ? 'pending' : image.naturalWidth > 0 ? 'loaded' : 'broken';
    addExternal('image', image.getAttribute('src'), 'img[src]');
    addExternal('image', image.currentSrc, 'img.currentSrc');
    addSrcset(image.getAttribute('srcset'), 'img[srcset]');
    return { index, id: image.id, alt: short(image.alt), src: short(image.getAttribute('src')), currentSrc: short(image.currentSrc), loading: image.loading, complete: image.complete, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, visible: rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden', status };
  });
  for (const source of document.querySelectorAll('picture source[srcset]')) addSrcset(source.srcset, 'picture source[srcset]');
  for (const image of document.querySelectorAll('svg image')) addExternal('image', image.getAttribute('href') || image.getAttribute('xlink:href'), 'svg image[href]');
  const scripts = [...document.scripts].map(script => {
    addExternal('script', script.getAttribute('src'), 'script[src]');
    return { src: short(script.src), type: script.type || 'classic', inline: !script.src };
  });
  for (const link of document.querySelectorAll('link[href]')) addExternal(link.rel.includes('stylesheet') ? 'stylesheet' : 'link', link.getAttribute('href'), `link[rel=${link.rel}]`);
  const viewport = { width: innerWidth, height: innerHeight, devicePixelRatio };
  const scrolling = document.scrollingElement ?? document.documentElement;
  const scrollWidth = Math.max(scrolling.scrollWidth, document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0);
  const scrollHeight = Math.max(scrolling.scrollHeight, document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0);
  const overflowElements = [];
  let inspected = 0;
  for (const element of document.querySelectorAll('*')) {
    inspected += 1;
    const style = getComputedStyle(element);
    for (const property of ['backgroundImage', 'borderImageSource', 'listStyleImage', 'maskImage']) {
      for (const match of String(style[property] ?? '').matchAll(/url\(["']?([^"')]+)["']?\)/g)) addExternal('image', match[1], `css.${property}`);
    }
    if (overflowElements.length >= 30 || ['HTML', 'BODY', 'SCRIPT', 'STYLE', 'HEAD', 'META', 'LINK'].includes(element.tagName)) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || style.visibility === 'hidden' || style.display === 'none') continue;
    if (rect.left < -1 || rect.top < -1 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1) {
      overflowElements.push({ tag: element.tagName.toLowerCase(), id: element.id, class: short(typeof element.className === 'string' ? element.className : ''), left: Math.round(rect.left), top: Math.round(rect.top), right: Math.round(rect.right), bottom: Math.round(rect.bottom) });
    }
  }
  return {
    url: location.href, title: document.title, readyState: document.readyState, viewport,
    overflow: { horizontal: scrollWidth > innerWidth + 1, vertical: scrollHeight > innerHeight + 1, scrollWidth, scrollHeight, viewportWidth: innerWidth, viewportHeight: innerHeight, outOfViewportElements: overflowElements },
    images: { total: images.length, loaded: images.filter(image => image.status === 'loaded').length, broken: images.filter(image => image.status === 'broken').length, pending: images.filter(image => image.status === 'pending').length, empty: images.filter(image => image.status === 'empty').length, items: images },
    scripts, externalReferences: [...external.values()], inspectedElementCount: inspected,
  };
}

async function waitForDocument(cdp, sessionId, timeoutMs, settleMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ready = await evaluate(cdp, sessionId, () => document.readyState);
    if (ready === 'complete') break;
    if (Date.now() >= deadline) throw new Error(`Document did not reach readyState=complete within ${timeoutMs}ms`);
    await sleep(50);
  }
  // Bounded font wait, then two frames and a short settle delay for transitions.
  await evaluate(cdp, sessionId, async () => {
    if (document.fonts?.ready) await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 1500))]);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  if (settleMs > 0) await sleep(settleMs);
}

function summarize(report) {
  const summary = { viewports: report.viewports.length, screenshots: 0, pageExceptions: 0, consoleErrors: 0, networkFailures: 0, httpErrors: 0, brokenImages: 0, pendingImages: 0, overflowCheckpoints: 0, externalImagesOrScripts: 0, externalNetworkUrls: 0, failedCustomChecks: 0, dialogs: 0 };
  const allExternal = new Set();
  const imageOrScript = new Set();
  for (const viewport of report.viewports) {
    summary.pageExceptions += viewport.pageExceptions.length;
    summary.consoleErrors += viewport.console.filter(entry => entry.level === 'error' || entry.level === 'assert').length;
    summary.networkFailures += viewport.network.failures.length;
    summary.httpErrors += viewport.network.httpErrors.length;
    summary.failedCustomChecks += viewport.checks.filter(check => !check.passed).length;
    summary.dialogs += viewport.dialogs.length;
    for (const request of viewport.network.externalRequests) {
      allExternal.add(request.url);
      if (request.type === 'Image' || request.type === 'Script') imageOrScript.add(request.url);
    }
    for (const checkpoint of viewport.checkpoints) {
      if (checkpoint.screenshot) summary.screenshots += 1;
      summary.brokenImages += checkpoint.images.broken;
      summary.pendingImages += checkpoint.images.pending;
      if (checkpoint.overflow.horizontal || checkpoint.overflow.vertical) summary.overflowCheckpoints += 1;
      for (const reference of checkpoint.externalReferences) {
        allExternal.add(reference.url);
        if (reference.kind === 'image' || reference.kind === 'script') imageOrScript.add(reference.url);
      }
    }
  }
  summary.externalImagesOrScripts = imageOrScript.size;
  summary.externalNetworkUrls = allExternal.size;
  report.summary = summary;
  const issues = ['pageExceptions', 'consoleErrors', 'networkFailures', 'httpErrors', 'brokenImages', 'pendingImages', 'overflowCheckpoints', 'externalNetworkUrls', 'failedCustomChecks', 'dialogs'];
  report.findings = issues.filter(key => summary[key] > 0).map(kind => ({ kind, count: summary[kind] }));
  report.status = report.toolError ? 'tool-error' : report.findings.length ? 'findings' : 'passed';
  report.exitCode = report.toolError ? 2 : report.findings.length ? 1 : 0;
}

export async function runQa(options) {
  const { entry, checks, browser, settleMs = 250, timeoutMs = 15000 } = options;
  if (!entry || !path.isAbsolute(entry)) throw new Error('HTML entry must be an absolute local path.');
  if (!Number.isFinite(settleMs) || settleMs < 0 || settleMs > 60000) throw new Error('settleMs must be between 0 and 60000.');
  if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) throw new Error('timeoutMs must be between 100 and 120000.');
  if (!(await stat(entry)).isFile()) throw new Error('HTML entry is not a regular file.');
  if (checks && (!path.isAbsolute(checks) || !(await stat(checks)).isFile())) throw new Error('Checks module must be an absolute path to a regular JS module.');
  const outputDir = await ensureOutputDir(options.outputDir);
  const profileRoot = await ensureOutputDir(path.join(QA_ROOT, 'profiles'));
  const executable = await pickBrowser(browser);
  const report = {
    schemaVersion: 1, startedAt: new Date().toISOString(), entry: path.resolve(entry), entryUrl: pathToFileURL(entry).href, outputDir,
    checksModule: checks ? path.resolve(checks) : null, networkPolicy: 'Block HTTP/HTTPS/WS/WSS/FTP requests; file/data/blob resources remain available.',
    scope: 'Only this entry and states visited by the optional checks module; this report does not imply all course pages were visited.',
    browser: { executable, pid: null, profile: null, version: null, close: { requested: false, acknowledged: false, processExited: false, forcedKill: false, profileRemoved: false } },
    viewports: [], toolError: null,
  };
  let cdp;
  let child;
  let profile;
  const state = { exited: false, code: null, signal: null, error: null };
  try {
    let customChecks;
    if (checks) {
      const imported = await import(pathToFileURL(checks).href);
      customChecks = imported.default ?? imported.run;
      if (typeof customChecks !== 'function') throw new Error('Checks module must export default async function(qa), or a named run function.');
    }
    profile = await mkdtemp(path.join(profileRoot, 'chrome-qa-'));
    report.browser.profile = profile;
    const args = [
      '--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
      '--disable-sync', '--disable-default-apps', '--disable-extensions', '--disable-breakpad', '--disable-crash-reporter',
      '--disable-features=Translate,MediaRouter,OptimizationHints', '--metrics-recording-only', '--force-device-scale-factor=1',
      '--window-size=1366,768', 'about:blank',
    ];
    child = spawn(executable, args, { stdio: 'ignore', windowsHide: true, env: { ...process.env, TMP: profile, TEMP: profile, TMPDIR: profile } });
    report.browser.pid = child.pid ?? null;
    child.once('error', error => { state.error = error; });
    child.once('exit', (code, signal) => { state.exited = true; state.code = code; state.signal = signal; });
    const endpoint = await waitForActivePort(profile, state, timeoutMs);
    cdp = await CdpClient.connect(endpoint.url, timeoutMs);
    report.browser.debuggingPort = endpoint.port;
    report.browser.version = await cdp.send('Browser.getVersion');
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' });
    for (const dimensions of DEFAULT_VIEWPORTS) {
      const viewport = { ...dimensions, console: [], pageExceptions: [], browserLog: [], dialogs: [], network: { requestCount: 0, failures: [], httpErrors: [], externalRequests: [] }, checks: [], checkpoints: [] };
      report.viewports.push(viewport);
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      let detachTelemetry;
      try {
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        detachTelemetry = attachTelemetry(cdp, sessionId, viewport);
        const send = (method, params = {}, commandTimeoutMs) => cdp.send(method, params, sessionId, commandTimeoutMs);
        await send('Page.enable');
        await send('Runtime.enable');
        await send('Network.enable');
        await send('Log.enable');
        await send('Network.setCacheDisabled', { cacheDisabled: true });
        await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Network.setBlockedURLs', { urls: BLOCKED_URLS });
        await send('Emulation.setDeviceMetricsOverride', { ...dimensions, screenWidth: dimensions.width, screenHeight: dimensions.height, deviceScaleFactor: 1, mobile: false });
        let captureIndex = 0;
        const evaluatePage = (source, settings) => evaluate(cdp, sessionId, source, settings);
        const inspect = () => evaluatePage(inspectDocument);
        const screenshot = async (label = 'page', settings = {}) => {
          const filename = `${dimensions.width}x${dimensions.height}-${String(++captureIndex).padStart(3, '0')}-${safeLabel(label)}.png`;
          const destination = path.join(outputDir, filename);
          const params = { format: 'png', fromSurface: true, captureBeyondViewport: false };
          if (settings.fullPage) {
            const metrics = await send('Page.getLayoutMetrics');
            const size = metrics.cssContentSize ?? metrics.contentSize;
            params.captureBeyondViewport = true;
            params.clip = { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height), scale: 1 };
          }
          const result = await send('Page.captureScreenshot', params);
          await writeFile(destination, Buffer.from(result.data, 'base64'));
          return destination;
        };
        const capture = async (label = 'page', settings = {}) => {
          await waitForDocument(cdp, sessionId, timeoutMs, settings.settleMs ?? settleMs);
          const checkpoint = { label: String(label), ...(await inspect()), screenshot: await screenshot(label, settings) };
          viewport.checkpoints.push(checkpoint);
          return checkpoint;
        };
        const navigate = async filePathOrUrl => {
          const url = path.isAbsolute(filePathOrUrl) ? pathToFileURL(filePathOrUrl).href : String(filePathOrUrl);
          if (new URL(url).protocol !== 'file:') throw new Error('navigate() only accepts absolute local paths or file:// URLs.');
          const navigation = await send('Page.navigate', { url });
          if (navigation.errorText) throw new Error(`Navigation failed: ${navigation.errorText}`);
          await waitForDocument(cdp, sessionId, timeoutMs, settleMs);
          return url;
        };
        const waitFor = async (source, settings = {}) => {
          const deadline = Date.now() + (settings.timeoutMs ?? timeoutMs);
          for (;;) {
            const value = await evaluatePage(source);
            if (value) return value;
            if (Date.now() >= deadline) throw new Error(`waitFor timed out: ${String(source).slice(0, 160)}`);
            await sleep(settings.intervalMs ?? 50);
          }
        };
        const record = (name, passed, detail = null) => {
          const check = { name: String(name), passed: Boolean(passed), detail };
          viewport.checks.push(check);
          return check;
        };
        await navigate(report.entryUrl);
        await capture('initial');
        if (customChecks) {
          // Trusted Node module, once per viewport; full raw CDP access is exposed.
          const result = await customChecks({ cdp, sessionId, targetId, send, evaluate: evaluatePage, screenshot, capture, inspect, navigate, waitFor, sleep, record, viewport: { ...dimensions }, entry: report.entry, entryUrl: report.entryUrl, outputDir });
          if (result !== undefined) {
            viewport.customResult = result;
            if (result && typeof result.passed === 'boolean') record('custom module result', result.passed);
          }
          await capture('after-custom-checks');
        }
      } finally {
        try { await cdp.send('Target.closeTarget', { targetId }); }
        finally { detachTelemetry?.(); }
      }
    }
  } catch (error) {
    report.toolError = errorInfo(error);
  } finally {
    if (cdp) {
      report.browser.close.requested = true;
      try {
        await cdp.send('Browser.close', {}, undefined, 5000);
        report.browser.close.acknowledged = true;
      } catch (error) {
        // Some Chromium builds close the connection before acknowledging Browser.close.
        report.browser.close.message = error.message;
      }
    }
    if (child) {
      await waitForExit(state, 7000);
      if (!state.exited && child.pid) {
        // Only the exact ChildProcess we spawned; never enumerate or kill by browser name.
        report.browser.close.forcedKill = child.kill();
        await waitForExit(state, 3000);
      }
      report.browser.close.processExited = state.exited;
      report.browser.close.exitCode = state.code;
      report.browser.close.signal = state.signal;
      if (!state.exited && !report.toolError) report.toolError = { name: 'ShutdownError', message: 'Owned browser process did not exit.' };
      if (report.browser.close.forcedKill && !report.toolError) report.toolError = { name: 'ShutdownError', message: 'Browser required an owned-process kill fallback; normal CDP shutdown did not complete.' };
    }
    cdp?.close();
    if (profile && state.exited) {
      try {
        assertInside(profileRoot, profile);
        await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
        report.browser.close.profileRemoved = true;
      } catch (error) {
        report.browser.close.profileCleanupError = error.message;
        if (!report.toolError) report.toolError = { name: 'ProfileCleanupError', message: error.message };
      }
    }
    report.finishedAt = new Date().toISOString();
    summarize(report);
    await writeFile(path.join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  return report;
}

export function parseCli(args) {
  if (args.includes('--help') || args.includes('-h')) return { help: true };
  const positional = [];
  const options = {};
  const names = { '--checks': 'checks', '--browser': 'browser', '--settle-ms': 'settleMs', '--timeout-ms': 'timeoutMs' };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (Object.hasOwn(names, argument)) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${argument}`);
      options[names[argument]] = argument.endsWith('-ms') ? Number(value) : value;
    } else if (argument.startsWith('-')) throw new Error(`Unknown option: ${argument}`);
    else positional.push(argument);
  }
  if (positional.length !== 2) throw new Error('Usage: node cdp-qa.mjs <absolute-entry.html> <output-dir-inside-html_qa> [--checks absolute-checks.mjs] [--browser absolute-browser.exe] [--settle-ms 250] [--timeout-ms 15000]');
  return { ...options, entry: positional[0], outputDir: positional[1] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseCli(process.argv.slice(2));
    if (options.help) console.log('node cdp-qa.mjs <absolute-entry.html> <output-dir-inside-html_qa> [--checks absolute-checks.mjs] [--browser absolute-browser.exe] [--settle-ms 250] [--timeout-ms 15000]\nExit: 0 passed; 1 QA findings; 2 tooling/argument failure. Only file:// navigation; no HTTP server; network requests blocked.');
    else {
      const report = await runQa(options);
      console.log(JSON.stringify({ status: report.status, exitCode: report.exitCode, report: path.join(report.outputDir, 'report.json'), summary: report.summary, toolError: report.toolError }));
      process.exitCode = report.exitCode;
    }
  } catch (error) {
    console.error(JSON.stringify({ status: 'tool-error', exitCode: 2, error: errorInfo(error) }));
    process.exitCode = 2;
  }
}
