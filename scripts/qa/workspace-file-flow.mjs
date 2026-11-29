import { officeMenu } from './studio-navigation.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, open, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { strFromU8 } from 'fflate';
import sharp from 'sharp';
import { writePsdBuffer } from 'ag-psd';
import { Document, ImageRun, Packer, Paragraph, TextRun } from 'docx';
import * as XLSX from 'xlsx';

const largeBytes = 300 * 1024 ** 2;
const title = '文件与文档流转验收';
const target = '关联文档示例';

export async function seedWorkspaceFileFlow(fixture) {
  const documents = [
    { title, body: '## 重复标题\n第一段\n## 重复标题\n第二段\n\n本地链接：\n跨文档链接：' },
    { title: target, body: '## 摘要\n目标文档摘要\n## 明细\n目标文档明细' },
  ];
  for (const doc of documents) {
    const receipt = await fixture.call('POST', `/v1/projects/${fixture.projectId}/documents`, doc);
    assert.equal(receipt.statusCode, 201);
  }
}

function rarHeader(blockType, flags, fields) {
  const header = Buffer.alloc(7 + fields.length);
  header[2] = blockType;
  header.writeUInt16LE(flags, 3);
  header.writeUInt16LE(header.length, 5);
  fields.copy(header, 7);
  header.writeUInt16LE(crc32(header.subarray(2)) & 0xffff);
  return header;
}

function rarFileHeader(name, length, checksum) {
  const filename = Buffer.from(name);
  const body = Buffer.alloc(25 + filename.length);
  body.writeUInt32LE(length, 0);
  body.writeUInt32LE(length, 4);
  body[8] = 2;
  body.writeUInt32LE(checksum, 9);
  body.writeUInt32LE(0x5a210000, 13);
  body[17] = 20;
  body[18] = 0x30;
  body.writeUInt16LE(filename.length, 19);
  body.writeUInt32LE(0x20, 21);
  filename.copy(body, 25);
  return rarHeader(0x74, 0x8000, body);
}

async function largeRar(path) {
  const archive = await open(path, 'w');
  try {
    const zeroes = Buffer.alloc(1024 ** 2);
    let checksum = 0;
    for (let size = 0; size < largeBytes; size += zeroes.length) checksum = crc32(zeroes, checksum);
    const head = Buffer.concat([Buffer.from([82, 97, 114, 33, 26, 7, 0]), rarHeader(0x73, 0, Buffer.alloc(6)), rarFileHeader('big.bin', largeBytes, checksum)]);
    const message = Buffer.from('# RAR member\n按需展开的内容');
    await archive.write(head, 0, head.length, 0);
    const tail = Buffer.concat([rarFileHeader('readme.md', message.length, crc32(message)), message, rarHeader(0x7b, 0x4000, Buffer.alloc(0))]);
    await archive.write(tail, 0, tail.length, head.length + largeBytes);
  } finally { await archive.close(); }
}

async function largePsd(path, smallPsd, thumbnail) {
  const colorBytes = smallPsd.readUInt32BE(26);
  const resourceLengthAt = 30 + colorBytes;
  const resourceBytes = smallPsd.readUInt32BE(resourceLengthAt);
  const filler = Buffer.alloc(12);
  filler.write('8BIM');
  filler.writeUInt16BE(0x7001, 4);
  filler.writeUInt32BE(largeBytes, 8);
  const photo = Buffer.alloc(40 + thumbnail.length + thumbnail.length % 2);
  photo.write('8BIM'); photo.writeUInt16BE(1036, 4); photo.writeUInt32BE(28 + thumbnail.length, 8);
  photo.writeUInt32BE(1, 12); photo.writeUInt32BE(48, 16); photo.writeUInt32BE(32, 20);
  photo.writeUInt32BE(144, 24); photo.writeUInt32BE(144 * 32, 28); photo.writeUInt32BE(thumbnail.length, 32);
  photo.writeUInt16BE(24, 36); photo.writeUInt16BE(1, 38); thumbnail.copy(photo, 40);
  const head = Buffer.concat([smallPsd.subarray(0, resourceLengthAt + 4), filler]);
  head.writeUInt32BE(resourceBytes + filler.length + largeBytes + photo.length, resourceLengthAt);
  const tail = Buffer.concat([photo, smallPsd.subarray(resourceLengthAt + 4)]);
  const file = await open(path, 'w');
  try {
    await file.write(head, 0, head.length, 0);
    await file.write(tail, 0, tail.length, head.length + largeBytes);
  } finally { await file.close(); }
}

/** Adds a large stored member without constructing a second copy of the package in memory. */
async function padZip(path, zip, name) {
  const end = Buffer.from(zip.subarray(zip.length - 22));
  assert.equal(end.readUInt32LE(), 0x06054b50);
  const centralAt = end.readUInt32LE(16);
  const centralSize = end.readUInt32LE(12);
  const filename = Buffer.from(name);
  const local = Buffer.alloc(30 + filename.length);
  const entry = Buffer.alloc(46 + filename.length);
  const chunk = Buffer.alloc(1024 ** 2);
  let checksum = 0;
  for (let size = 0; size < largeBytes; size += chunk.length) checksum = crc32(chunk, checksum);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(largeBytes, 18); local.writeUInt32LE(largeBytes, 22); local.writeUInt16LE(filename.length, 26); filename.copy(local, 30);
  entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 6); local.copy(entry, 8, 6, 30);
  entry.writeUInt32LE(centralAt, 42); filename.copy(entry, 46);
  end.writeUInt16LE(end.readUInt16LE(8) + 1, 8);
  end.writeUInt16LE(end.readUInt16LE(10) + 1, 10);
  end.writeUInt32LE(centralSize + entry.length, 12);
  end.writeUInt32LE(centralAt + local.length + largeBytes, 16);
  const head = Buffer.concat([zip.subarray(0, centralAt), local]);
  const tail = Buffer.concat([zip.subarray(centralAt, centralAt + centralSize), entry, end]);
  const output = await open(path, 'w');
  try {
    await output.write(head, 0, head.length, 0);
    await output.write(tail, 0, tail.length, head.length + largeBytes);
  } finally { await output.close(); }
}

export async function verifyWorkspaceFileFlow({ page, openDocument, getDocument, download, checkViewports, artifacts, until }) {
  const scratch = await mkdtemp(join(tmpdir(), 'xiutu-file-flow-'));
  const paths = [];
  const temp = (name) => { const path = join(scratch, name); paths.push(path); return path; };
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await openDocument(page, title);
    if (!(await page.locator('.project-rich-document .ProseMirror').isVisible())) await page.getByRole('button', { name: '文字排版', exact: true }).click();
    const editor = page.locator('.project-rich-document .ProseMirror');
    const putLinkAt = async (text) => {
      await editor.getByText(text, { exact: true }).click();
      await page.keyboard.press('End');
      await page.getByRole('button', { name: '插入链接', exact: true }).click();
    };
    await putLinkAt('本地链接：');
    await page.getByRole('tab', { name: '本文标题', exact: true }).click();
    await page.getByRole('button', { name: '重复标题 (2)', exact: true }).click();
    await putLinkAt('跨文档链接：');
    await page.getByRole('tab', { name: '项目文档', exact: true }).click();
    await page.getByRole('button', { name: target, exact: true }).click();
    await page.getByRole('button', { name: '明细', exact: true }).click();
    await officeMenu(page,'插入与页面工具');
    await page.getByRole('button', { name: '排版设置', exact: true }).click();
    await officeMenu(page,'插入与页面工具',false);
    await page.getByRole('button', { name: '页面水印', exact: true }).click();
    await page.getByLabel('水印文字', { exact: true }).fill('内部 & 审阅');
    await page.getByRole('button', { name: '应用水印', exact: true }).click();
    assert.notEqual(await page.locator('.doc-page').evaluate((element) => getComputedStyle(element).backgroundImage), 'none');
    await page.getByRole('button', { name: '保存文档', exact: true }).click();
    const saved = await until(() => getDocument(title), (doc) => !!doc?.formatting?.layout?.watermark, 'Saved settings and links');
    assert.equal(saved.formatting.layout.watermark.text, '内部 & 审阅');
    assert.match(saved.formatting.paragraphs.find((p) => p.line === 2).anchor, /^h_[a-f0-9]{32}$/);
    const exported = await download(page, '.docx');
    assert.match(strFromU8(exported['word/header1.xml']), /内部 &amp; 审阅/);
    assert.match(strFromU8(exported['word/document.xml']), /w:anchor="Heading_2"/);
    await editor.locator('a[data-doc-link^="#@h_"]').click({ modifiers: ['Control'] });
    assert.match(await editor.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest('p')?.nextElementSibling?.textContent), /第二段/);
    await editor.getByText('明细', { exact: true }).click({ modifiers: ['Control'] });
    const openTitle = () => page.getByLabel('文档标题', { exact: true }).inputValue();
    await until(openTitle, (value) => value === target, 'Opened the linked document');
    await page.getByRole('button', { name: '返回 ' + title, exact: true }).click();
    await until(openTitle, (value) => value === title, 'Returned to the original document');

    const raster = sharp({ create: { width: 48, height: 32, channels: 3, background: '#4c8f7f' } });
    const [png, jpeg] = await Promise.all([raster.clone().png().toBuffer(), raster.clone().jpeg().toBuffer()]);
    const embedded = await Packer.toBuffer(new Document({ sections: [{ children: [
      new Paragraph({ children: [new TextRun({ text: '可读的 Word 正文', bold: true })] }),
      new Paragraph({ children: [new ImageRun({ type: 'png', data: png, transformation: { width: 48, height: 32 } })] }),
    ] }] }));
    const docx = temp('large-word.docx');
    await padZip(docx, embedded, 'word/embeddings/large.bin');
    const sheet = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(sheet, XLSX.utils.aoa_to_sheet([['区域', '销售'], ['华中', 12345]]), '明细表');
    const xlsx = temp('large-sheet.xlsx');
    await padZip(xlsx, XLSX.write(sheet, { type: 'buffer', bookType: 'xlsx' }), 'xl/media/large.bin');
    const pixels = new Uint8ClampedArray(4 * 4 * 4).fill(255);
    const psdData = writePsdBuffer({ width: 4, height: 4, imageData: { width: 4, height: 4, data: pixels },
      children: [{ name: '实际图层', left: 0, top: 0, right: 4, bottom: 4, imageData: { width: 4, height: 4, data: pixels } }] });
    const psd = temp('small-layer.psd');
    const psdBig = temp('large-image.psd');
    const rar = temp('large-archive.rar');
    await Promise.all([writeFile(psd, psdData), largePsd(psdBig, psdData, jpeg), largeRar(rar)]);

    await officeMenu(page,'文件操作');
    await page.getByRole('button', { name: '打开文件', exact: true }).click();
    const center = page.getByRole('dialog', { name: '文件中心', exact: true });
    const picker = center.locator('input[aria-label="打开文件"]');
    await center.getByText('拖入文件、文件夹或压缩包', { exact: true }).waitFor();
    await picker.setInputFiles(rar);
    await center.getByRole('button', { name: '展开压缩包', exact: true }).click();
    await center.getByRole('button', { name: /big\.bin/ }).click();
    await center.getByText('这个 RAR 条目解压后超过 96 MiB', { exact: false }).waitFor();
    await center.getByRole('button', { name: '返回文件列表', exact: true }).click();
    await center.getByRole('button', { name: /readme\.md/ }).click();
    await center.getByText('按需展开的内容', { exact: true }).waitFor();
    await center.getByRole('button', { name: '返回文件列表', exact: true }).click();
    await center.getByRole('navigation', { name: '位置' }).getByRole('button').first().click();
    await center.getByRole('button', { name: /large-archive\.rar/ }).click();
    await center.getByRole('button', { name: '下载', exact: true }).waitFor();

    await picker.setInputFiles(psd);
    await center.getByText('实际图层', { exact: true }).waitFor();
    assert.equal(await center.locator('img[alt="small-layer.psd"]').evaluate((img) => img.decode().then(() => img.naturalWidth)), 4);
    await picker.setInputFiles(psdBig);
    await center.getByText('嵌入缩略图 · 48 × 32', { exact: true }).waitFor();
    assert.equal(await center.locator('img[alt="large-image.psd"]').evaluate((img) => img.decode().then(() => img.naturalWidth)), 48);

    await picker.setInputFiles(xlsx);
    await center.getByText('明细表', { exact: true }).waitFor();
    await center.getByRole('gridcell', { name: '12345', exact: true }).waitFor();

    await picker.setInputFiles(docx);
    await center.getByText('可读的 Word 正文', { exact: true }).waitFor();
    const picture = center.locator('.fc-paper img');
    assert.equal(await picture.evaluate((img) => img.decode().then(() => img.naturalWidth)), 48);
    assert.match(await picture.getAttribute('src'), /^blob:/);
    await checkViewports(page, center, 'workspace-file-center');
    await page.setViewportSize({ width: 1400, height: 900 });
    await center.getByRole('button', { name: '追加到本文', exact: true }).click();
    await center.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '保存文档', exact: true }).click();
    const appended = await until(() => getDocument(title), (doc) => !!doc?.body.includes('可读的 Word 正文'), 'Saved appended material');
    assert.match(appended.body, /## large-word\n可读的 Word 正文/);
    assert.equal(appended.formatting.layout.watermark.text, '内部 & 审阅');
    await page.screenshot({ path: resolve(artifacts, 'workspace-linked-watermarked-document.png'), animations: 'disabled' });
    return { archiveMiB: 300, photoshopMiB: 300, wordMiB: 300, excelMiB: 300, duplicateHeading: true, crossDocumentReturn: true, wordWatermark: true, appendedAndSaved: true };
  } finally {
    await Promise.all(paths.map((path) => unlink(path).catch(() => {})));
    await rmdir(scratch).catch(() => {});
  }
}
