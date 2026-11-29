import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { readPresentation } from '@ai-xiutu/contracts';
const origin = new URL(process.env.STUDIO_QA_ORIGIN ?? 'http://127.0.0.1:5359');
if (!['localhost', '127.0.0.1'].includes(origin.hostname)) throw Error('Local QA only');
const sample = resolve(process.env.STUDIO_QA_MEDIA ?? '.data/integrated-color-tone.mp4');
const account = JSON.parse(
  await readFile(process.env.STUDIO_QA_LOGIN_FILE ?? '.data/integrated-actor.json', 'utf8'),
);
const out = resolve(process.env.STUDIO_QA_OUTPUT ?? 'artifacts/integrated-creation');
await mkdir(out, { recursive: true });
const browser = await chromium.launch(),
  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    acceptDownloads: true,
  });
const page = await context.newPage(),
  errors = [],
  steps = [];
page.on('pageerror', (e) => errors.push(e.message));
const b = (n) => page.getByRole('button', { name: n, exact: true }),
  l = (n) => page.getByLabel(n, { exact: true });
async function wait(fn, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw Error('Expected visible editor state');
}
async function download(control, option, file) {
  await page.getByRole('combobox', { name: control, exact: true }).click();
  const p = page.waitForEvent('download', { timeout: 30000 });
  await page.getByRole('option', { name: option, exact: true }).click();
  const d = await p;
  assert.equal(await d.failure(), null);
  const path = resolve(out, file);
  await d.saveAs(path);
  return path;
}
async function capture(key) {
  const sizes = [
    [1440, 900],
    [820, 1100],
    [390, 844],
    [844, 390],
  ];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(75);
    const result = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(result <= 1, key + ' overflow at ' + width);
    await page.screenshot({
      path: resolve(out, key + '-' + width + '.png'),
      animations: 'disabled',
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
async function timeline() {
  await page.locator('[data-action=create-work]').click();
  await b('音视频剪辑').click();
  await l('添加视频或音频').waitFor();
}
try {
  await page.goto(new URL('/#/studio', origin).href);
  await timeline();
  await l('作品名称').fill('剪辑与声音验收');
  await l('添加视频或音频').setInputFiles(sample);
  await page.locator('.timeline-strip button').waitFor();
  await l('片段字幕').fill('定格与混音');
  await l('入点（秒）').fill('0.15');
  await l('入点（秒）').press('Tab');
  await l('出点（秒）').fill('1.65');
  await l('出点（秒）').press('Tab');
  await l('定位到秒').fill('0.75');
  await l('定位到秒').press('Enter');
  await wait(
    async () =>
      Number(await l('片段播放位置').inputValue()) > 0.23 && (await b('在播放处分割').isEnabled()),
  );
  await b('在播放处分割').click();
  await wait(async () => (await page.locator('.timeline-strip button').count()) === 2);
  await b('后移片段').click();
  await b('保存时间线').click();
  await page.getByText('时间线已保存到本机。', { exact: true }).waitFor();
  await capture('timeline');
  await page.reload();
  await timeline();
  await l('本机时间线').selectOption({ label: '剪辑与声音验收 · V1' });
  await wait(async () => (await page.locator('.timeline-strip button').count()) === 2);
  const wav = await readFile(await download('交付时间线', 'WAV', '时间线混音.wav'));
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.ok(Math.abs((wav.length - 44) / 192000 - 1.5) < 0.02);
  let peak = 0;
  for (let i = 44; i < wav.length; i += 64) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  assert.ok(peak > 500);
  const vtt = await readFile(await download('交付时间线', 'WebVTT', '时间线字幕.vtt'), 'utf8');
  assert.ok(vtt.includes('定格与混音'));
  assert.equal(vtt.match(/-->/g).length, 2);
  const video = await download('交付时间线', '导出带声视频', '时间线示例.webm');
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', video], {
    encoding: 'utf8',
  });
  assert.equal(probe.status, 0, probe.stderr);
  const streams = JSON.parse(probe.stdout).streams;
  assert.ok(streams.some((s) => s.codec_type === 'video' && s.width === 1280));
  assert.ok(streams.some((s) => s.codec_type === 'audio'));
  const frame = await readFile(await download('交付时间线', '导出当前帧 PNG', '时间线截帧.png'));
  assert.equal(frame.readUInt32BE(16), 1280);
  steps.push(
    'Imported a real video with audio, trimmed, split, reordered, captioned, saved locally and reopened. Exported WAV with a measured nonzero signal, WebVTT, PNG and video with two verified streams.',
  );
  await page.getByRole('combobox', { name: '交付时间线' }).click();
  await page.getByRole('option', { name: '在修图中打开当前帧', exact: true }).click();
  await page
    .getByRole('dialog', { name: '音视频剪辑' })
    .waitFor({ state: 'hidden', timeout: 15000 });
  steps.push('Opened a captured timeline frame in the existing image editor.');
  const web = await context.newPage();
  await web.goto(new URL('/#/studio', origin).href);
  await web.getByRole('button', { name: '新建作品', exact: true }).first().click();
  await web.locator('[data-new-kind=webpage]').click();
  await web.getByTestId('auth-phone').fill(account.phone);
  await web.locator('input[name=password]').fill(account.password);
  await web.getByTestId('auth-form').locator('button[type=submit]').click();
  await web.locator('.presentation-editor').waitFor({ timeout: 25000 });
  const wb = (n) => web.getByRole('button', { name: n, exact: true }),
    wl = (n) => web.getByLabel(n, { exact: true });
  const stamp = '陶艺工作室开放日';
  await wl('文档标题').fill(stamp);
  await wl('页面名称').fill('走进工作室');
  await wb('插入文字').click();
  await wl('幻灯片文字').fill('看一次拉坯，试着捏一只属于自己的小碗。');
  await wb('项目图片').click();
  await wl('上传本地图片').setInputFiles('apps/web/public/about/stories/ceramics-original.webp');
  await wait(() => wl('选择项目图片').inputValue());
  await web
    .locator('.presentation-editor')
    .getByRole('button', { name: '插入', exact: true })
    .click();
  await wb('添加幻灯片').click();
  await wl('页面名称').fill('参加方式');
  await wb('插入文字').click();
  await wl('幻灯片文字').fill('到工作室前台登记，领取围裙与一份陶土。');
  await web.locator('.slide-page-strip button').first().click();
  await wb('网页设计').click();
  await wl('页面布局').selectOption('cards');
  await wl('当前区块的按钮文字').fill('查看参加方式');
  const link = await wl('跳转到区块')
    .getByRole('option', { name: '参加方式', exact: true })
    .getAttribute('value');
  await wl('跳转到区块').selectOption(link);
  await wb('预览网页').click();
  const preview = web.frameLocator('iframe[title="网页预览"]');
  await preview.getByRole('link', { name: '查看参加方式', exact: true }).waitFor();
  await wl('预览宽度').selectOption('390px');
  assert.ok((await web.locator('iframe[title="网页预览"]').boundingBox()).width <= 391);
  await wb('应用网页设计').click();
  await web.getByRole('combobox', { name: '下载文件' }).click();
  const pending = web.waitForEvent('download');
  await web.getByRole('option', { name: '独立网页 (.html)', exact: true }).click();
  const html = resolve(out, '开放日网页.html');
  await (await pending).saveAs(html);
  const offline = await browser.newContext({ offline: true });
  const visit = await offline.newPage();
  await visit.goto(pathToFileURL(html).href);
  await visit.getByRole('link', { name: '查看参加方式', exact: true }).click();
  await visit.getByText('到工作室前台登记，领取围裙与一份陶土。', { exact: true }).waitFor();
  assert.ok(
    await visit
      .locator('img')
      .first()
      .evaluate((i) => i.complete && i.naturalWidth > 0),
  );
  assert.ok(visit.url().endsWith(link));
  for (const [width, height] of [
    [1440, 900],
    [820, 1100],
    [390, 844],
    [844, 390],
  ]) {
    await visit.setViewportSize({ width, height });
    assert.ok(await visit.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await visit.evaluate(() => window.scrollTo(0, 0));
    await visit.screenshot({ path: resolve(out, 'website-' + width + '.png') });
  }
  await offline.close();
  const root = (
    await (
      await web.request.put(new URL('/v1/me/draft-project', origin).href, {
        data: {},
        headers: { Origin: origin.origin },
      })
    ).json()
  ).project;
  await wait(async () => {
    const response = await web.request.get(
      new URL('/v1/projects/' + root.id + '/documents', origin).href,
    );
    return (await response.json()).documents.some(
      (d) => d.title === stamp && readPresentation(d.body)?.site?.layout === 'cards',
    );
  });
  steps.push(
    'Created a responsive webpage, configured a section link, changed preview width, saved settings and opened the exported standalone HTML in an offline browser.',
  );
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(out, 'timeline-site-results.json'),
    JSON.stringify({ steps, errors }, null, 2),
  );
  console.log('Timeline and site passed.');
} catch (e) {
  await page.screenshot({ path: resolve(out, 'timeline-debug.png') }).catch(() => {});
  await writeFile(
    resolve(out, 'timeline-errors.json'),
    JSON.stringify(
      { steps, errors, alerts: await page.getByRole('alert').allTextContents() },
      null,
      2,
    ),
  );
  throw e;
} finally {
  await browser.close();
}
