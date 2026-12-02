// This fixture intentionally injects failures. Do not use it to certify courseware.
export default async function (qa) {
  const { evaluate, send, cdp, sessionId, record, waitFor, capture, sleep, viewport } = qa;
  record('file URL is used', await evaluate(() => location.protocol) === 'file:');
  const size = await evaluate(() => ({ width: innerWidth, height: innerHeight }));
  record('exact viewport', size.width === viewport.width && size.height === viewport.height, size);
  const asyncValue = await evaluate(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
    return { answer: 42 };
  });
  record('awaitPromise and returnByValue', asyncValue.answer === 42, asyncValue);
  const raw = await cdp.send('Runtime.evaluate', { expression: 'Promise.resolve({rawCdp: true})', awaitPromise: true, returnByValue: true }, sessionId);
  record('raw CDP entry works', raw.result.value.rawCdp === true);
  const title = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true });
  record('session-scoped send works', title.result.value.includes('工具自测'));
  await evaluate(() => {
    document.querySelector('#next').click();
    document.querySelector('#toggle-notes').click();
  });
  await waitFor(() => document.querySelector('#page-state').textContent === '第 2 页');
  const notes = await evaluate(() => ({ hidden: document.querySelector('#notes').hidden, expanded: document.querySelector('#toggle-notes').getAttribute('aria-expanded') }));
  record('navigation and notes interaction', !notes.hidden && notes.expanded === 'true', notes);
  await evaluate(() => {
    console.error('HTML_QA_CONTROLLED_CONSOLE_ERROR');
    setTimeout(() => { throw new Error('HTML_QA_CONTROLLED_PAGE_EXCEPTION'); }, 20);
    const missing = document.createElement('img');
    missing.id = 'missing-local-image';
    missing.src = './intentionally-missing-qa-image.png';
    missing.alt = '受控本地缺图';
    document.querySelector('main').append(missing);
    const remoteImage = document.createElement('img');
    remoteImage.id = 'external-image';
    remoteImage.src = 'https://html-qa-example.invalid/controlled-image.png';
    remoteImage.alt = '受控外部图片';
    document.querySelector('main').append(remoteImage);
    const remoteScript = document.createElement('script');
    remoteScript.src = 'https://html-qa-example.invalid/controlled-script.js';
    document.head.append(remoteScript);
    const overflow = document.createElement('div');
    overflow.id = 'controlled-overflow';
    overflow.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;opacity:0;width:calc(100vw + 100px);height:calc(100vh + 100px)';
    document.body.append(overflow);
  });
  await sleep(300);
  const checkpoint = await capture('controlled-interaction');
  record('loaded image remains loaded', checkpoint.images.items.some(image => image.id === 'loaded-image' && image.status === 'loaded'));
  record('missing local image is reported', checkpoint.images.items.some(image => image.id === 'missing-local-image' && image.status === 'broken'));
  record('both overflow axes are detected', checkpoint.overflow.horizontal && checkpoint.overflow.vertical);
  record('external image and script are identified', checkpoint.externalReferences.some(item => item.kind === 'image') && checkpoint.externalReferences.some(item => item.kind === 'script'));
  return { passed: true, purpose: 'Intentional fixture failures; not a final courseware QA result.' };
}
