#!/usr/bin/env node
// Online smoke checks: Node built-ins, native fetch/WebSocket, and installed Chrome.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(SCRIPT), 'online-smoke');
const VIEWPORTS = [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }];
const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || 'C:\\nonexistent', 'Google', 'Chrome', 'Application', 'chrome.exe'),
];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const errorInfo = error => ({ name: error.name || 'Error', message: error.message || String(error) });
const inside = (root, target) => {
  const relative = path.relative(root, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Output/profile path must stay inside ${root}: ${target}`);
  }
};
const sameOriginHttps = (value, origin) => {
  try { const url = new URL(value); return url.protocol === 'https:' && url.origin === origin && !url.username && !url.password; }
  catch { return false; }
};

// Check existing ancestors as well as the final path so a junction cannot redirect writes.
async function outputDirectory(value) {
  const target = path.resolve(value);
  inside(ROOT, target);
  await mkdir(ROOT, { recursive: true });
  const parentReal = await realpath(path.dirname(SCRIPT));
  const rootReal = await realpath(ROOT);
  if (path.relative(parentReal, rootReal).toLowerCase() !== 'online-smoke') {
    throw new Error('online-smoke must be a real child directory, not a redirected junction.');
  }
  let ancestor = target;
  for (;;) {
    try { inside(rootReal, await realpath(ancestor)); break; }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      ancestor = path.dirname(ancestor);
    }
  }
  await mkdir(target, { recursive: true });
  inside(rootReal, await realpath(target));
  return target;
}

class Cdp extends EventEmitter {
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
        else pending.resolve(message.result || {});
      } else this.emit('event', message);
    });
    socket.addEventListener('close', () => this.rejectAll('CDP WebSocket closed'));
    socket.addEventListener('error', () => this.rejectAll('CDP WebSocket error'));
  }
  static async connect(url, timeoutMs) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        socket.removeEventListener('open', opened);
        socket.removeEventListener('error', failed);
      };
      const opened = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); socket.close(); reject(new Error('CDP connection failed')); };
      const timer = setTimeout(() => { cleanup(); socket.close(); reject(new Error('CDP connection timed out')); }, timeoutMs);
      socket.addEventListener('open', opened);
      socket.addEventListener('error', failed);
    });
    return new Cdp(socket, timeoutMs);
  }
  send(method, params = {}, sessionId, timeoutMs = this.timeoutMs) {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error(`CDP disconnected: ${method}`));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      try { this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  rejectAll(message) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(`${message}: ${pending.method}`));
    }
    this.pending.clear();
  }
  close() { this.rejectAll('CDP disposed'); this.socket.close(); }
}

async function evaluate(cdp, sessionId, source) {
  const expression = typeof source === 'function' ? `(${source.toString()})()` : String(source);
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}

async function waitFor(probe, timeoutMs, interrupted, label) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    interrupted();
    const value = await probe();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`Timed out after ${timeoutMs}ms: ${label}`);
    await sleep(75);
  }
}

async function preflight(url, options, report, signal, interrupted) {
  // One bounded GET; follow only same-origin HTTPS redirects. Never save the response body.
  for (let attempt = 0; attempt <= options.retry404; attempt += 1) {
    interrupted();
    let current = url;
    let response;
    const redirects = [];
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs)]);
    for (let count = 0; count <= 5; count += 1) {
      response = await fetch(current, { redirect: 'manual', signal: requestSignal, cache: 'no-store' });
      const item = { url: current, status: response.status };
      redirects.push(item);
      await response.body?.cancel();
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const location = response.headers.get('location');
      if (!location || count === 5) throw new Error('Missing redirect location or too many redirects.');
      const next = new URL(location, current).href;
      if (!sameOriginHttps(next, options.origin)) throw new Error(`Blocked preflight redirect outside target HTTPS origin: ${next}`);
      current = next;
    }
    report.http.attempts.push({ attempt: attempt + 1, at: new Date().toISOString(), redirects, status: response.status, finalUrl: current });
    report.http.status = response.status;
    report.http.finalUrl = current;
    if (response.status !== 404 || attempt === options.retry404) return response.status === 200;
    await sleep(1500); // Explicit opt-in only; at most two short 404 retries.
  }
  return false;
}

async function pickChrome(requested) {
  for (const candidate of requested ? [requested] : CHROME_PATHS) {
    if (!path.isAbsolute(candidate)) throw new Error('--browser must be an absolute path to installed Chrome.');
    try { await access(candidate); return candidate; } catch { /* try next installed location */ }
  }
  throw new Error('Installed Chrome not found; use --browser with its absolute executable path.');
}

// Page-side inspection only. QA is read for total/availability, never used for click assertions.
function inspectPage() {
  const tidy = value => String(value || '').replace(/\s+/g, ' ').trim();
  const visible = element => {
    if (!element || element.hidden) return false;
    const style = getComputedStyle(element), rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
    if (!(rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight)) return false;
    return !element.closest('[hidden],[aria-hidden="true"]');
  };
  const heading = document.querySelector('#stage h1');
  const stage = document.querySelector('#stage');
  const notes = document.querySelector('#teacher-notes');
  const images = [...document.images].map((image, index) => ({
    index, src: (image.currentSrc || image.getAttribute('src') || '').slice(0, 500), alt: image.alt,
    complete: image.complete, naturalWidth: image.naturalWidth, visible: visible(image),
    state: !(image.currentSrc || image.getAttribute('src') || image.getAttribute('srcset')) ? 'empty' : !image.complete ? 'pending' : image.naturalWidth > 0 ? 'loaded' : 'broken',
  }));
  return {
    url: location.href, title: document.title, readyState: document.readyState,
    viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
    qa: { total: window.__CAMP_QA__?.total ?? null, goToAvailable: typeof window.__CAMP_QA__?.goTo === 'function' },
    pageNumber: tidy(document.querySelector('#page-number')?.textContent),
    pageTotal: tidy(document.querySelector('#page-total')?.textContent),
    heading: tidy(heading?.textContent), headingVisible: visible(heading),
    stageVisible: visible(stage), stageText: tidy(stage?.textContent).slice(0, 1200),
    notes: {
      hidden: notes?.hidden ?? true, visible: visible(notes), expanded: document.querySelector('#notes-toggle')?.getAttribute('aria-expanded'),
      items: [...document.querySelectorAll('#notes-list li')].map(item => ({ text: tidy(item.textContent), visible: visible(item), fontSize: parseFloat(getComputedStyle(item).fontSize) })),
    },
    images,
  };
}

// Sandboxed srcdoc is opaque by design: parse the actual source instead of accessing contentDocument.
function inspectPreview() {
  const frame = document.querySelector('#web-preview');
  if (!frame) return { found: false };
  const source = frame.srcdoc;
  const parsed = new DOMParser().parseFromString(source, 'text/html');
  const csp = [...parsed.querySelectorAll('meta[http-equiv]')].find(meta => meta.httpEquiv.toLowerCase() === 'content-security-policy')?.content || '';
  const directives = Object.fromEntries(csp.split(';').map(value => value.trim().split(/\s+/)).filter(parts => parts[0]).map(([name, ...values]) => [name.toLowerCase(), values]));
  const rect = frame.getBoundingClientRect();
  const style = getComputedStyle(frame);
  return {
    found: true, evidence: 'actual iframe attributes and parsed srcdoc; opaque child DOM not accessed',
    visible: rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight && style.visibility === 'visible' && style.display !== 'none',
    sandbox: [...frame.sandbox], referrerPolicy: frame.referrerPolicy, csp, directives,
    sourceLength: source.length, title: parsed.title, heading: parsed.querySelector('h1')?.textContent.trim() || '',
    bodyText: (parsed.body?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 1000),
    imageCount: parsed.images.length,
  };
}

async function runViewport(cdp, dimensions, options, report, interrupted) {
  const result = {
    ...dimensions, checks: [], checkpoints: [], clicks: [], console: [], exceptions: [], browserLog: [], dialogs: [], toolErrors: [],
    network: { requests: [], failures: [], httpErrors: [], blocked: [], timeouts: [], documentResponses: [] },
  };
  report.viewports.push(result);
  const record = (name, passed, detail) => result.checks.push({ name, passed: Boolean(passed), detail });
  const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
  let targetId, sessionId, timer;
  const sessions = new Map(), active = new Map(), tasks = new Set();
  let closing = false;
  const send = (method, params = {}, sid = sessionId) => cdp.send(method, params, sid);
  const evaluatePage = source => evaluate(cdp, sessionId, source);
  const runEventTask = work => {
    const task = work.catch(error => { if (!closing) result.toolErrors.push(errorInfo(error)); }).finally(() => tasks.delete(task));
    tasks.add(task);
  };
  const onEvent = event => {
    if (!sessions.has(event.sessionId)) return;
    const p = event.params || {}, sid = event.sessionId, key = `${sid}:${p.requestId}`;
    if (event.method === 'Target.attachedToTarget') {
      sessions.set(p.sessionId, p.targetInfo);
      runEventTask(configure(p.sessionId, p.targetInfo.type).then(() => send('Runtime.runIfWaitingForDebugger', {}, p.sessionId)).catch(async error => {
        await cdp.send('Target.closeTarget', { targetId: p.targetInfo.targetId }).catch(() => {});
        throw error;
      }));
    } else if (event.method === 'Fetch.requestPaused') {
      const url = p.request.url;
      // Embedded data/about:srcdoc have no remote origin and normally bypass Fetch interception.
      const inline = /^(data:|about:(?:blank|srcdoc)(?:[?#]|$))/i.test(url);
      const allowed = sameOriginHttps(url, options.origin) || inline;
      if (!allowed) result.network.blocked.push({ url, resourceType: p.resourceType, reason: 'Only target-origin HTTPS network resources are allowed.' });
      runEventTask(send(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId: p.requestId, ...(!allowed ? { errorReason: 'BlockedByClient' } : {}) }, sid));
    } else if (event.method === 'Runtime.consoleAPICalled') {
      result.console.push({ type: p.type, text: (p.args || []).map(value => value.value ?? value.description ?? value.type).map(value => typeof value === 'string' ? value : JSON.stringify(value)).join(' '), sessionId: sid });
    } else if (event.method === 'Runtime.exceptionThrown') {
      const detail = p.exceptionDetails || {};
      result.exceptions.push({ text: detail.exception?.description || detail.text, url: detail.url || detail.stackTrace?.callFrames?.[0]?.url, line: detail.lineNumber, sessionId: sid });
    } else if (event.method === 'Log.entryAdded') result.browserLog.push(p.entry);
    else if (event.method === 'Network.requestWillBeSent') {
      const request = { url: p.request.url, type: p.type, requestId: p.requestId, sessionId: sid };
      active.set(key, { ...request, started: Date.now() });
      result.network.requests.push(request);
      if (/^(https?|wss?|ftp|file|blob):/i.test(request.url) && !sameOriginHttps(request.url, options.origin)) {
        result.network.blocked.push({ url: request.url, resourceType: request.type, reason: 'Request violates target-origin HTTPS policy (including browser-level blocks).' });
      }
    } else if (event.method === 'Network.webSocketCreated') {
      result.network.blocked.push({ url: p.url, resourceType: 'WebSocket', reason: 'WebSocket requests are not allowed.' });
    } else if (event.method === 'Network.responseReceived') {
      if (p.response.status >= 400) result.network.httpErrors.push({ url: p.response.url, status: p.response.status, type: p.type });
      if (p.type === 'Document') result.network.documentResponses.push({ url: p.response.url, status: p.response.status, frameId: p.frameId, sessionId: sid });
    } else if (event.method === 'Network.loadingFailed') {
      result.network.failures.push({ ...active.get(key), errorText: p.errorText, blockedReason: p.blockedReason, canceled: p.canceled });
      active.delete(key);
    } else if (event.method === 'Network.loadingFinished') active.delete(key);
    else if (event.method === 'Page.javascriptDialogOpening') {
      result.dialogs.push({ type: p.type, message: p.message });
      runEventTask(send('Page.handleJavaScriptDialog', { accept: false }, sid));
    }
  };
  async function configure(sid, type) {
    // Configure paused OOPIF/worker targets before running any of their scripts/requests.
    await send('Network.enable', {}, sid);
    await send('Network.setCacheDisabled', { cacheDisabled: true }, sid);
    await send('Network.setBypassServiceWorker', { bypass: true }, sid);
    await send('Network.setBlockedURLs', { urls: ['http://*', 'ws://*', 'wss://*', 'ftp://*', 'file://*'] }, sid);
    await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, sid);
    await send('Runtime.enable', {}, sid);
    if (type === 'page' || type === 'iframe') { await send('Page.enable', {}, sid); await send('Log.enable', {}, sid); }
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sid);
  }
  cdp.on('event', onEvent);
  try {
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId });
    ({ targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId }));
    ({ sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }));
    sessions.set(sessionId, { targetId, type: 'page' });
    await configure(sessionId, 'page');
    await send('Emulation.setDeviceMetricsOverride', { ...dimensions, screenWidth: dimensions.width, screenHeight: dimensions.height, deviceScaleFactor: 1, mobile: false });
    timer = setInterval(() => {
      for (const [key, request] of active) {
        if (Date.now() - request.started < options.timeoutMs) continue;
        active.delete(key);
        result.network.timeouts.push({ ...request, timeoutMs: options.timeoutMs });
        runEventTask(send('Page.stopLoading'));
      }
    }, 250);
    const navigation = await send('Page.navigate', { url: options.url });
    if (navigation.errorText) throw new Error(`Navigation failed: ${navigation.errorText}`);
    await waitFor(() => evaluatePage(() => document.readyState === 'complete'), options.timeoutMs, interrupted, 'document complete');
    await waitFor(() => evaluatePage(() => !!document.querySelector('#stage h1')), options.timeoutMs, interrupted, 'rendered first heading');

    const checkpoint = async label => {
      await evaluatePage(async () => {
        if (document.fonts?.ready) await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 1500))]);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      // Wait for visited-state image requests and network telemetry without retrying failed requests.
      const deadline = Date.now() + options.timeoutMs;
      while (Date.now() < deadline) {
        interrupted();
        const pending = await evaluatePage(() => [...document.images].some(image => (image.currentSrc || image.getAttribute('src') || image.getAttribute('srcset')) && !image.complete));
        if (!pending && active.size === 0 && tasks.size === 0) break;
        await sleep(75);
      }
      await sleep(250);
      const state = await evaluatePage(inspectPage);
      const filename = `${dimensions.width}x${dimensions.height}-${label}.png`;
      const screenshot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
      await writeFile(path.join(options.outputDir, filename), Buffer.from(screenshot.data, 'base64'));
      result.checkpoints.push({ label, ...state, screenshot: filename });
      record(`${label}: no broken/pending images`, state.images.every(image => image.state !== 'broken' && image.state !== 'pending'), state.images.filter(image => ['broken', 'pending'].includes(image.state)));
      return state;
    };
    // Browser Input dispatch, hit testing, and DOM-visible state form the click evidence.
    const click = async selector => {
      interrupted();
      const point = await evaluatePage(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el || el.disabled || el.hidden) return null;
        const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        if (s.display === 'none' || s.visibility !== 'visible' || Number(s.opacity) === 0 || !(r.width > 0 && r.height > 0 && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) || !(hit === el || el.contains(hit))) return null;
        return { x, y, label: el.getAttribute('aria-label') || el.textContent.trim() };
      })()`);
      if (!point) throw new Error(`Control is not visible, enabled, and clickable: ${selector}`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      result.clicks.push({ selector, ...point, input: 'CDP Input.dispatchMouseEvent' });
    };
    const checkStep = async (name, work) => {
      try { await work(); }
      catch (error) { interrupted(); record(name, false, errorInfo(error)); }
    };
    const home = await checkpoint('01-home');
    record('viewport dimensions', home.viewport.width === dimensions.width && home.viewport.height === dimensions.height, home.viewport);
    const mainResponses = result.network.documentResponses.filter(item => item.sessionId === sessionId && item.frameId === navigation.frameId);
    record('browser main document HTTP 200', mainResponses.some(item => item.status === 200 && sameOriginHttps(item.url, options.origin)), mainResponses);
    record('real __CAMP_QA__.total === 115', home.qa.total === 115, home.qa);
    record('homepage visible at screen 1', home.pageNumber === '1' && home.pageTotal === '115' && home.headingVisible && home.stageVisible && home.stageText.length > 0 && new URL(home.url).hash === '#screen/1', { pageNumber: home.pageNumber, heading: home.heading, url: home.url });
    record('homepage document.title', home.title.startsWith('1/115 · ') && home.title.includes('两天造物营') && !!home.heading && home.title.includes(home.heading), home.title);
    await checkStep('real next click changes visible screen to 2', async () => {
      await click('#next');
      await waitFor(() => evaluatePage(() => document.querySelector('#page-number')?.textContent.trim() === '2'), options.timeoutMs, interrupted, 'next to screen 2');
      const second = await checkpoint('02-next');
      record('real next click changes visible screen to 2', second.pageNumber === '2' && second.headingVisible && !!second.heading && second.heading !== home.heading && second.title.startsWith('2/115 · ') && new URL(second.url).hash === '#screen/2', { heading: second.heading, title: second.title, url: second.url });
    });
    await checkStep('real prev click returns visible screen to 1', async () => {
      await click('#prev');
      await waitFor(() => evaluatePage(() => document.querySelector('#page-number')?.textContent.trim() === '1'), options.timeoutMs, interrupted, 'prev to screen 1');
      const first = await checkpoint('03-prev');
      record('real prev click returns visible screen to 1', first.pageNumber === '1' && first.headingVisible && first.heading === home.heading && first.title === home.title && new URL(first.url).hash === '#screen/1', { heading: first.heading, title: first.title, url: first.url });
    });
    await checkStep('real notes click reveals readable notes', async () => {
      await click('#notes-toggle');
      await waitFor(() => evaluatePage(() => document.querySelector('#teacher-notes')?.hidden === false), options.timeoutMs, interrupted, 'teacher notes open');
      const notes = (await checkpoint('04-notes')).notes;
      record('real notes click reveals readable notes', notes.visible && !notes.hidden && notes.expanded === 'true' && notes.items.length > 0 && notes.items.every(item => item.text.length > 0) && notes.items.some(item => item.visible && item.fontSize >= 12), notes);
      await click('#close-notes');
      await waitFor(() => evaluatePage(() => document.querySelector('#teacher-notes')?.hidden === true), options.timeoutMs, interrupted, 'teacher notes close');
    });
    await checkStep('screen 27 isolated iframe and CSP', async () => {
      if (!home.qa.goToAvailable) throw new Error('Real __CAMP_QA__.goTo is unavailable.');
      // The only QA method call in this tool: jump to zero-based index 26, never simulate clicks.
      await evaluatePage(() => { window.__CAMP_QA__.goTo(26); });
      await waitFor(() => evaluatePage(() => document.querySelector('#page-number')?.textContent.trim() === '27' && !!document.querySelector('#web-preview')?.srcdoc), options.timeoutMs, interrupted, 'screen 27 preview');
      const page = await checkpoint('05-screen-27-preview');
      const preview = await evaluatePage(inspectPreview);
      result.preview = preview;
      record('screen 27 visible after QA jump', page.pageNumber === '27' && page.headingVisible && page.title.startsWith('27/115 · '), { heading: page.heading, title: page.title });
      record('iframe sandbox allows scripts without same-origin', preview.found && preview.visible && preview.sandbox.length === 1 && preview.sandbox[0] === 'allow-scripts' && !preview.sandbox.includes('allow-same-origin'), preview.sandbox);
      const directives = preview.directives || {};
      const none = name => directives[name]?.length === 1 && directives[name][0] === "'none'";
      record('iframe CSP isolates network and active content', !!preview.csp && ['default-src', 'connect-src', 'frame-src', 'object-src', 'base-uri', 'form-action'].every(none) && directives['script-src']?.length === 1 && directives['script-src'][0] === "'unsafe-inline'" && directives['img-src']?.length === 1 && directives['img-src'][0] === 'data:' && preview.referrerPolicy === 'no-referrer', { csp: preview.csp, referrerPolicy: preview.referrerPolicy });
      record('iframe actual srcdoc contains title and lesson DOM', preview.sourceLength > 0 && preview.title.length > 0 && preview.heading.includes('欢迎来到我们的太空站') && preview.bodyText.includes(preview.heading), { evidence: preview.evidence, title: preview.title, heading: preview.heading, bodyText: preview.bodyText, imageCount: preview.imageCount });
    });
    await sleep(250);
    if (tasks.size) await Promise.all([...tasks]);
    record('no uncaught JavaScript exceptions', result.exceptions.length === 0, result.exceptions);
    record('no console.error/assert', !result.console.some(item => item.type === 'error' || item.type === 'assert'), result.console.filter(item => item.type === 'error' || item.type === 'assert'));
    record('no browser error log', !result.browserLog.some(item => item.level === 'error'), result.browserLog.filter(item => item.level === 'error'));
    record('no failed same-origin resources', !result.network.failures.some(item => sameOriginHttps(item.url, options.origin)) && !result.network.httpErrors.some(item => sameOriginHttps(item.url, options.origin)), { failures: result.network.failures, httpErrors: result.network.httpErrors });
    record('no blocked off-origin/non-HTTPS requests or request timeouts', result.network.blocked.length === 0 && result.network.timeouts.length === 0, { blocked: result.network.blocked, timeouts: result.network.timeouts });
    record('no dialogs', result.dialogs.length === 0, result.dialogs);
  } catch (error) {
    record('viewport execution completed', false, errorInfo(error));
    await send('Page.stopLoading').catch(() => {});
    if (sessionId) {
      try {
        const screenshot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
        result.failureScreenshot = `${dimensions.width}x${dimensions.height}-failure.png`;
        await writeFile(path.join(options.outputDir, result.failureScreenshot), Buffer.from(screenshot.data, 'base64'));
      } catch (captureError) { result.failureCaptureError = errorInfo(captureError); }
    }
    interrupted();
  } finally {
    clearInterval(timer);
    closing = true;
    if (targetId) await cdp.send('Target.closeTarget', { targetId }).catch(error => result.toolErrors.push(errorInfo(error)));
    await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(error => result.toolErrors.push(errorInfo(error)));
    await Promise.all([...tasks]);
    cdp.off('event', onEvent);
  }
  return result;
}

async function waitForExit(state, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (!state.exited && Date.now() < deadline) await sleep(75);
  return state.exited;
}

export async function runSmoke(input) {
  if (typeof fetch !== 'function' || typeof WebSocket !== 'function') throw new Error('Use Node 22+ with built-in fetch and WebSocket.');
  const entry = new URL(input.url);
  if (!sameOriginHttps(entry.href, entry.origin)) throw new Error('URL must use HTTPS and must not contain credentials.');
  entry.hash = 'screen/1';
  const options = { timeoutMs: 15000, retry404: 0, ...input, url: entry.href, origin: entry.origin };
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 1000 || options.timeoutMs > 60000) throw new Error('--timeout-ms must be an integer from 1000 to 60000.');
  if (!Number.isInteger(options.retry404) || options.retry404 < 0 || options.retry404 > 2) throw new Error('--retry-404 must be 0, 1, or 2.');
  options.outputDir = await outputDirectory(options.outputDir);
  const report = {
    schemaVersion: 1, startedAt: new Date().toISOString(), requestedUrl: input.url, entryUrl: options.url, outputDir: options.outputDir,
    networkPolicy: { remote: `Only HTTPS ${options.origin}; same-origin redirects only. Embedded data/about:blank/about:srcdoc are local inline content. HTTP/WS/WSS/FTP/file and other origins are blocked.`, downloads: 'deny', requestTimeoutMs: options.timeoutMs, retry404: options.retry404, retryDelayMs: 1500 },
    scope: 'Online path/resource/runtime smoke at 1366x768 and 1920x1080: screens 1, 2 and 27 plus teacher notes. Not the local 156-interaction suite or print acceptance. Opaque preview content uses actual srcdoc source evidence.',
    http: { attempts: [], status: null }, browser: { executable: null, pid: null, profile: null, close: { requested: false, acknowledged: false, processExited: false, forcedKill: false, profileRemoved: false } },
    viewports: [], toolErrors: [], interrupted: null,
  };
  const controller = new AbortController();
  const interrupted = () => { if (controller.signal.aborted) throw controller.signal.reason; };
  const onSignal = signal => { report.interrupted = signal; controller.abort(new Error(`Interrupted by ${signal}`)); };
  const onInt = () => onSignal('SIGINT'), onTerm = () => onSignal('SIGTERM');
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);
  let child, cdp, profile, profileRoot;
  const state = { exited: false, code: null, error: null };
  try {
    const preflightUrl = new URL(options.url); preflightUrl.hash = '';
    if (await preflight(preflightUrl.href, options, report, controller.signal, interrupted)) {
      report.browser.executable = await pickChrome(options.browser);
      profileRoot = await outputDirectory(path.join(ROOT, '.profiles'));
      profile = await mkdtemp(path.join(profileRoot, 'online-smoke-'));
      report.browser.profile = profile;
      const args = [
        '--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
        '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
        '--disable-sync', '--disable-default-apps', '--disable-extensions', '--disable-breakpad', '--disable-crash-reporter',
        '--disable-features=Translate,MediaRouter,OptimizationHints', '--metrics-recording-only', '--force-device-scale-factor=1',
        '--window-size=1366,768', 'about:blank',
      ];
      child = spawn(report.browser.executable, args, { stdio: 'ignore', windowsHide: true, env: { ...process.env, TMP: profile, TEMP: profile, TMPDIR: profile } });
      report.browser.pid = child.pid || null;
      child.once('error', error => { state.error = error; });
      child.once('exit', (code, signal) => { state.exited = true; state.code = code; state.signal = signal; });
      const endpoint = await waitFor(async () => {
        if (state.error) throw state.error;
        if (state.exited) throw new Error(`Chrome exited before CDP readiness: ${state.code}`);
        try {
          const [portText, route] = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
          const port = Number(portText);
          return Number.isInteger(port) && port > 0 && port <= 65535 && route?.startsWith('/devtools/browser/') ? { port, url: `ws://127.0.0.1:${port}${route}` } : null;
        } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
      }, options.timeoutMs, interrupted, 'owned Chrome dynamic CDP port');
      report.browser.debuggingPort = endpoint.port;
      cdp = await Cdp.connect(endpoint.url, options.timeoutMs);
      report.browser.version = await cdp.send('Browser.getVersion');
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' });
      for (const dimensions of VIEWPORTS) {
        interrupted();
        await runViewport(cdp, dimensions, options, report, interrupted);
      }
    }
  } catch (error) { report.toolErrors.push(errorInfo(error)); }
  finally {
    if (cdp) {
      report.browser.close.requested = true;
      try { await cdp.send('Browser.close', {}, undefined, 5000); report.browser.close.acknowledged = true; }
      catch (error) { report.browser.close.message = error.message; }
    }
    if (child?.pid) {
      await waitForExit(state, 7000);
      if (!state.exited) { report.browser.close.forcedKill = child.kill(); await waitForExit(state, 3000); }
      report.browser.close.processExited = state.exited;
      report.browser.close.exitCode = state.code;
      report.browser.close.signal = state.signal;
      if (!state.exited || report.browser.close.forcedKill) report.toolErrors.push({ name: 'ShutdownError', message: 'Owned Chrome did not close normally; inspect browser.close.' });
    }
    cdp?.close();
    if (profile && (!child?.pid || state.exited)) {
      try {
        // Verify the exact owned temporary path before deletion. Never kill by browser name.
        inside(profileRoot, profile);
        inside(await realpath(profileRoot), await realpath(profile));
        if (!path.basename(profile).startsWith('online-smoke-')) throw new Error('Unexpected profile directory name.');
        await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
        report.browser.close.profileRemoved = true;
      } catch (error) { report.toolErrors.push(errorInfo(error)); report.browser.close.profileCleanupError = error.message; }
    }
    for (const viewport of report.viewports) report.toolErrors.push(...viewport.toolErrors);
    report.summary = {
      viewports: report.viewports.length, checks: report.viewports.reduce((sum, item) => sum + item.checks.length, 0),
      failedChecks: report.viewports.flatMap(item => item.checks.filter(check => !check.passed).map(check => ({ viewport: `${item.width}x${item.height}`, ...check }))),
      screenshots: report.viewports.flatMap(item => [...item.checkpoints.map(checkpoint => checkpoint.screenshot), ...(item.failureScreenshot ? [item.failureScreenshot] : [])]),
    };
    report.finishedAt = new Date().toISOString();
    report.status = report.toolErrors.length ? 'tool-error' : report.http.status === 404 ? 'not-deployed' : report.http.status !== 200 || report.summary.failedChecks.length || report.viewports.length !== 2 ? 'findings' : 'passed';
    report.exitCode = report.toolErrors.length ? 2 : report.status === 'passed' ? 0 : 1;
    process.off('SIGINT', onInt);
    process.off('SIGTERM', onTerm);
    await writeFile(path.join(options.outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  return report;
}

const USAGE = 'node online-smoke.mjs URL OUTPUT [--browser ABSOLUTE_CHROME_PATH] [--timeout-ms 15000] [--retry-404 0]\nOUTPUT must be inside deployment/online-smoke/. Default: no deployment wait. Opt-in 404 retries: at most 2, 1500ms apart.\nExit: 0 passed; 1 findings/not-deployed; 2 arguments/tool/cleanup failure.';
export function parseCli(args) {
  if (args.includes('--help') || args.includes('-h')) return { help: true };
  const positional = [], options = {};
  const names = { '--browser': 'browser', '--timeout-ms': 'timeoutMs', '--retry-404': 'retry404' };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (Object.hasOwn(names, argument)) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${argument}`);
      options[names[argument]] = argument === '--browser' ? value : Number(value);
    } else if (argument.startsWith('-')) throw new Error(`Unknown option: ${argument}`);
    else positional.push(argument);
  }
  if (positional.length !== 2) throw new Error(USAGE);
  return { ...options, url: positional[0], outputDir: positional[1] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT) {
  try {
    const options = parseCli(process.argv.slice(2));
    if (options.help) console.log(USAGE);
    else {
      const report = await runSmoke(options);
      console.log(JSON.stringify({ status: report.status, exitCode: report.exitCode, report: path.join(report.outputDir, 'report.json'), summary: report.summary, toolErrors: report.toolErrors }));
      process.exitCode = report.exitCode;
    }
  } catch (error) { console.error(JSON.stringify({ status: 'tool-error', exitCode: 2, error: errorInfo(error) })); process.exitCode = 2; }
}
