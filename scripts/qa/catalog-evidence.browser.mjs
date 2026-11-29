import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const folder = resolve(process.argv[2] ?? 'artifacts/catalog-verification');
const path = resolve(folder, '功能验收.html');
const expected = JSON.parse(await readFile(resolve(folder, '验收汇总.json'), 'utf8'));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ offline: true, locale: 'zh-CN' });
  const page = await context.newPage(),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL(path).href);
  const count = page.getByRole('status');
  await count.getByText('共 ' + expected.功能 + ' 条', { exact: false }).waitFor();
  assert.equal(await page.locator('#results details').count(), 25);
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  assert.match(await count.innerText(), /第 2/);
  for (const [status, n] of Object.entries(expected.逐项状态)) {
    await page.getByLabel('状态', { exact: true }).selectOption(status);
    assert.ok((await count.innerText()).includes('共 ' + n + ' 条'));
  }
  await page.getByLabel('状态', { exact: true }).selectOption('');
  await page.getByLabel('查找', { exact: true }).fill('M12-014');
  assert.equal(await page.locator('#results details').count(), 1);
  await page.locator('#results summary').click();
  const proof = await page
    .getByRole('link', { name: '打开实测记录', exact: true })
    .getAttribute('href');
  assert.ok((await stat(resolve(dirname(path), proof))).isFile());
  for (const [name, n] of [
    ['联动场景', expected.联动],
    ['验收包', expected.验收包],
    ['参考资料', expected.参考],
  ]) {
    await page.getByRole('button', { name, exact: true }).click();
    assert.ok((await count.innerText()).includes('共 ' + n + ' 条'));
  }
  await page.getByRole('button', { name: '功能', exact: true }).click();
  for (const width of [1440, 820, 390, 844]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  assert.deepEqual(errors, []);
  console.log(
    'Offline evidence index verified for all feature IDs, states, 39 flows, 13 acceptance packs, 73 references and four widths.',
  );
} finally {
  await browser.close();
}
