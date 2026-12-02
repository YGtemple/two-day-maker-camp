#!/usr/bin/env node
import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { QA_ROOT, DEFAULT_VIEWPORTS, ensureOutputDir, parseCli, runQa } from './cdp-qa.mjs';

const entry = path.join(QA_ROOT, 'fixtures', 'smoke.html');
const runId = new Date().toISOString().replace(/[:.]/g, '-');
const outputRoot = await ensureOutputDir(path.join(QA_ROOT, 'selftest-results', runId));
const assertions = [];
const results = [];
const check = (name, condition) => { assert.ok(condition, name); assertions.push(name); };

async function assertShutdown(report) {
  check(`${report.outputDir}: Browser.close was requested`, report.browser.close.requested);
  check(`${report.outputDir}: owned browser exited`, report.browser.close.processExited);
  check(`${report.outputDir}: no kill fallback`, !report.browser.close.forcedKill);
  check(`${report.outputDir}: temporary profile removed`, report.browser.close.profileRemoved);
  await assert.rejects(access(report.browser.profile), { code: 'ENOENT' });
  assertions.push(`${report.outputDir}: profile removal independently verified`);
  // The CDP endpoint must no longer accept connections.
  await assert.rejects(fetch(`http://127.0.0.1:${report.browser.debuggingPort}/json/version`, { signal: AbortSignal.timeout(1000) }));
  assertions.push(`${report.outputDir}: owned CDP port is closed`);
}

async function assertScreenshots(report) {
  for (const viewport of report.viewports) {
    for (const checkpoint of viewport.checkpoints) {
      const png = await readFile(checkpoint.screenshot);
      check('PNG signature is valid', png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
      check(`PNG is ${viewport.width}x${viewport.height}`, png.readUInt32BE(16) === viewport.width && png.readUInt32BE(20) === viewport.height);
    }
  }
}

try {
  check('CLI accepts required absolute entry and output', parseCli([entry, outputRoot]).entry === entry);
  assert.throws(() => parseCli([entry]), /Usage/);
  assertions.push('CLI rejects missing output');
  assert.throws(() => parseCli([entry, outputRoot, '--unknown']), /Unknown/);
  assertions.push('CLI rejects unknown arguments');
  await assert.rejects(ensureOutputDir(path.join(QA_ROOT, '..', 'must-not-be-created')), /inside html_qa/);
  assertions.push('Output traversal outside html_qa is rejected before mkdir');

  const clean = await runQa({ entry, outputDir: path.join(outputRoot, 'clean') });
  results.push({ name: 'clean-fixture', status: clean.status, report: path.join(clean.outputDir, 'report.json') });
  check('Clean fixture has no tooling error', clean.toolError === null);
  check('Clean fixture passes with exit code 0', clean.status === 'passed' && clean.exitCode === 0);
  check('Both required viewports were visited', clean.viewports.length === DEFAULT_VIEWPORTS.length);
  check('Clean fixture console was captured', clean.viewports.every(viewport => viewport.console.some(entry => entry.text.includes('HTML_QA_SMOKE_READY'))));
  check('Embedded image loaded at both viewports', clean.viewports.every(viewport => viewport.checkpoints[0].images.loaded === 1));
  await assertScreenshots(clean);
  await assertShutdown(clean);

  const controlled = await runQa({ entry, outputDir: path.join(outputRoot, 'controlled-errors'), checks: path.join(QA_ROOT, 'fixtures', 'selftest-checks.mjs') });
  results.push({ name: 'controlled-errors', status: controlled.status, report: path.join(controlled.outputDir, 'report.json') });
  check('Controlled run has no tooling error', controlled.toolError === null);
  check('Controlled failures produce findings and exit code 1', controlled.status === 'findings' && controlled.exitCode === 1);
  check('All custom API and interaction checks pass', controlled.viewports.every(viewport => viewport.checks.length >= 10 && viewport.checks.every(check => check.passed)));
  check('Controlled page exception captured twice', controlled.viewports.every(viewport => viewport.pageExceptions.some(exception => exception.text.includes('HTML_QA_CONTROLLED_PAGE_EXCEPTION'))));
  check('Controlled console error captured twice', controlled.viewports.every(viewport => viewport.console.some(entry => entry.level === 'error' && entry.text.includes('HTML_QA_CONTROLLED_CONSOLE_ERROR'))));
  check('Missing local resource captured twice', controlled.viewports.every(viewport => viewport.network.failures.some(failure => failure.url?.includes('intentionally-missing-qa-image.png'))));
  check('External image and script are recorded', controlled.summary.externalImagesOrScripts === 2);
  check('External requests were actually blocked', controlled.viewports.every(viewport => viewport.network.failures.filter(failure => failure.url?.includes('html-qa-example.invalid')).length === 2 && viewport.network.failures.filter(failure => failure.url?.includes('html-qa-example.invalid')).every(failure => failure.blockedReason === 'inspector')));
  check('Both overflow axes are reported', controlled.viewports.every(viewport => viewport.checkpoints.some(checkpoint => checkpoint.overflow.horizontal && checkpoint.overflow.vertical)));
  check('No custom API check failed', controlled.summary.failedCustomChecks === 0);
  await assertScreenshots(controlled);
  await assertShutdown(controlled);

  const failure = await runQa({ entry, outputDir: path.join(outputRoot, 'custom-module-failure'), checks: path.join(QA_ROOT, 'fixtures', 'throw-checks.mjs') });
  results.push({ name: 'custom-module-failure', status: failure.status, report: path.join(failure.outputDir, 'report.json') });
  check('Custom module error is reported with exit code 2', failure.exitCode === 2 && failure.toolError?.message.includes('HTML_QA_CONTROLLED_CHECK_MODULE_FAILURE'));
  await assertShutdown(failure);

  const result = { status: 'passed', scope: 'Tool fixtures only; final courseware has not been supplied or tested.', assertionCount: assertions.length, assertions, runs: results, outputRoot };
  await writeFile(path.join(outputRoot, 'selftest-summary.json'), `${JSON.stringify(result, null, 2)}\n`);
  await writeFile(path.join(QA_ROOT, 'selftest-results', 'latest.json'), `${JSON.stringify({ status: result.status, assertionCount: result.assertionCount, outputRoot, summary: path.join(outputRoot, 'selftest-summary.json') }, null, 2)}\n`);
  console.log(JSON.stringify({ status: result.status, assertionCount: result.assertionCount, outputRoot }));
} catch (error) {
  await mkdir(outputRoot, { recursive: true });
  await writeFile(path.join(outputRoot, 'selftest-summary.json'), `${JSON.stringify({ status: 'failed', error: { name: error.name, message: error.message, stack: error.stack }, assertions, runs: results, outputRoot }, null, 2)}\n`);
  console.error(JSON.stringify({ status: 'failed', error: error.message, outputRoot }));
  process.exitCode = 1;
}
