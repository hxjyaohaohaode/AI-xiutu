import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { readOfficeBlock } from '@ai-xiutu/contracts';
import { unzipSync, strFromU8 } from 'fflate';

const origin = new URL(process.env.STUDIO_QA_ORIGIN ?? 'http://127.0.0.1:5362');
if (!['localhost', '127.0.0.1'].includes(origin.hostname)) throw Error('Requires local preview');
const out = resolve(process.env.STUDIO_QA_OUTPUT ?? 'artifacts/catalog-verification/office-native');
const account = JSON.parse(
  await readFile(process.env.STUDIO_QA_LOGIN_FILE ?? '.data/integrated-actor.json', 'utf8'),
);
const name = '外部配图文档-' + Date.now();
const file = {
  name: name + '.docx',
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  buffer: await readFile(resolve(out, '外部配图文档.docx')),
};
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  locale: 'zh-CN',
  acceptDownloads: true,
});
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const btn = (name) => page.getByRole('button', { name, exact: true });
async function waitForDoc(project, count) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const result = await page.request.get(
      new URL('/v1/projects/' + project + '/documents', origin).href,
    );
    assert.equal(result.status(), 200);
    const doc = (await result.json()).documents.find((d) => d.title === name);
    const pictures = doc?.body
      .split('\n')
      .map(readOfficeBlock)
      .filter((e) => e?.kind === 'image');
    if (pictures?.length === count) return { doc, pictures };
    await new Promise((r) => setTimeout(r, 150));
  }
  throw Error('Saved Word picture blocks missing');
}
async function openFile() {
  await btn('打开文件').click();
  const center = page.getByRole('dialog', { name: '文件中心', exact: true });
  await center.locator('input[aria-label="打开文件"]').setInputFiles(file);
  await center.getByText('保存或追加时，将把 1 张内嵌图片保存到当前项目素材库。').waitFor();
  const im = center.locator('.fc-paper img').first();
  assert.ok(
    await im.evaluate(async (el) => {
      await el.decode();
      return el.src.startsWith('blob:') && el.naturalWidth > 100;
    }),
  );
  return center;
}
try {
  await page.goto(new URL('/#/studio', origin).href);
  await page.locator('[data-action="create-work"]').click();
  await page.locator('[data-new-kind="document"]').click();
  await page.getByTestId('auth-phone').fill(account.phone);
  await page.locator('input[name="password"]').fill(account.password);
  await page.getByTestId('auth-form').locator('button[type="submit"]').click();
  await btn('打开文件').waitFor({ timeout: 30000 });
  const home = (
    await (
      await page.request.put(new URL('/v1/me/draft-project', origin).href, {
        data: {},
        headers: { Origin: origin.origin },
      })
    ).json()
  ).project;
  const center = await openFile();
  await center.getByRole('button', { name: '保存为项目文档', exact: true }).click();
  await center.waitFor({ state: 'hidden' });
  const first = await waitForDoc(home.id, 1);
  assert.equal(
    (
      await page.request.get(
        new URL('/v1/assets/' + first.pictures[0].assetId + '/file', origin).href,
      )
    ).status(),
    200,
  );
  assert.ok(
    first.doc.body.indexOf('实拍图在此段之后。') <
      first.doc.body.indexOf(first.pictures[0].assetId),
  );
  const second = await openFile();
  await second.getByRole('button', { name: '追加到本文', exact: true }).click();
  await second.waitFor({ state: 'hidden' });
  const save = btn('保存文档');
  if (await save.isEnabled()) await save.click();
  const appended = await waitForDoc(home.id, 2);
  assert.ok(appended.pictures.every((p) => p.assetId === first.pictures[0].assetId));
  assert.ok(appended.doc.version > first.doc.version);
  await page.goto(
    new URL('/#/studio?project=' + home.id + '&document=' + appended.doc.id, origin).href,
  );
  await page.reload();
  await page.getByRole('combobox', { name: '下载文件', exact: true }).click();
  const dl = page.waitForEvent('download');
  await page.getByRole('option', { name: /\.docx/i }).click();
  const download = await dl;
  assert.equal(await download.failure(), null);
  const target = resolve(out, '外部配图文档追加后.docx');
  await download.saveAs(target);
  const files = unzipSync(await readFile(target));
  assert.equal([...strFromU8(files['word/document.xml']).matchAll(/<w:drawing[ >]/g)].length, 2);
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(out, 'docx-import-browser.json'),
    JSON.stringify(
      {
        localPreview: true,
        projectSave: true,
        projectAppend: true,
        pictures: 2,
        uniqueAssets: 1,
        bodyOrderPreserved: true,
        versionsAdvanced: true,
        exportedDrawings: 2,
        errors,
      },
      null,
      2,
    ),
  );
  console.log('Word pictures preserved through preview, save, append, reload and export.');
} catch (e) {
  console.error(
    'Stopped at',
    page.url().replace(/[?].*$/, ''),
    await page.getByRole('alert').allTextContents(),
  );
  throw e;
} finally {
  await browser.close();
}
