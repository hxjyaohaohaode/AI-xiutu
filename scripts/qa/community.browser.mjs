import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { collaborationFixture } from '../../apps/api/test/collaboration-fixture.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.includes('test') || process.env.CI !== 'true')
  throw Error('Use a disposable test database with CI=true');
const port = Number(process.env.BROWSER_WEB_PORT ?? 4194),
  origin = 'http://127.0.0.1:' + port;
const out = resolve(process.env.BROWSER_ARTIFACT_DIR ?? 'artifacts/catalog-verification/community');
await mkdir(out, { recursive: true });
const click = (p, name) => p.getByRole('button', { name, exact: true }).click();
const suffix = String(Date.now()).slice(-6),
  workTitle = '社区封面验收 ' + suffix,
  crewTitle = '封面制作组 ' + suffix;
const log = [],
  views = [],
  errors = [];
let f, web, browser;
try {
  f = await collaborationFixture(url, { origin });
  await f.app.listen({ host: '127.0.0.1', port: 0 });
  process.env.PORT = String(f.app.server.address().port);
  web = await preview({
    configFile: resolve('apps/web/vite.config.ts'),
    preview: { host: '127.0.0.1', port, strictPort: true },
  });
  browser = await chromium.launch();
  async function inspect(p, surface) {
    const dialog = p.getByRole('dialog', { name: '消息与协作' });
    for (const [name, width, height] of [
      ['desktop', 1440, 900],
      ['tablet', 820, 1100],
      ['phone', 390, 844],
      ['landscape', 844, 390],
    ]) {
      await p.setViewportSize({ width, height });
      await dialog.locator('nav').scrollIntoViewIfNeeded();
      const sizes = await dialog.evaluate((el) => ({
        client: el.clientWidth,
        scroll: el.scrollWidth,
        root: document.documentElement.scrollWidth,
      }));
      assert.ok(
        sizes.scroll <= sizes.client + 2 && sizes.root <= width + 2,
        JSON.stringify({ surface, name, sizes }),
      );
      await p.screenshot({ path: resolve(out, surface + '-' + name + '.png') });
      views.push({ surface, name, width, height, ...sizes });
    }
    await p.setViewportSize({ width: 1440, height: 900 });
  }
  async function open(who) {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    });
    await ctx.addCookies([
      { name: 'xiutu_session', value: f.actors[who].cookie.split('=')[1], url: origin },
    ]);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(15000);
    await p.goto(origin + '/#/studio');
    await p.getByRole('button', { name: '账户：' + who, exact: true }).waitFor();
    await click(p, '消息与协作');
    return p;
  }
  const a = await open('owner'),
    b = await open('editor');
  await click(a, '联系人');
  await a.getByRole('combobox', { name: '团队通讯录' }).selectOption(f.teamId);
  await click(a, 'editor');
  await a.getByRole('textbox', { name: '申请留言' }).fill('一起修订样片');
  await click(a, '添加好友');
  await click(b, '联系人');
  await b.getByText('一起修订样片', { exact: true }).waitFor();
  await click(b, '接受');
  await click(a, '消息');
  await click(a, '新建群聊');
  await a.getByRole('textbox', { name: '群名称' }).fill('项目协作验收');
  await a.getByRole('checkbox', { name: 'editor' }).check();
  await click(a, '创建群聊');
  await a.getByRole('textbox', { name: '消息内容' }).fill('加入前的内容');
  await click(a, '发送');
  await a.getByText('加入前的内容', { exact: true }).waitFor();
  await click(b, '消息');
  await click(b, '接受群邀请');
  await b.getByText('暂无消息', { exact: true }).waitFor();
  assert.equal(await b.getByText('加入前的内容', { exact: true }).count(), 0);
  await b.getByRole('textbox', { name: '消息内容' }).fill('讨论演示封面');
  await click(b, '发送');
  await a.getByText('讨论演示封面', { exact: true }).waitFor();
  const original = a
    .locator('article')
    .filter({ has: a.getByText('讨论演示封面', { exact: true }) });
  await original.getByLabel('消息操作').click();
  await original.getByRole('button', { name: '回复', exact: true }).click();
  await a.getByRole('textbox', { name: '消息内容' }).fill('封面采用原图');
  await click(a, '发送');
  await b.getByText('封面采用原图', { exact: true }).waitFor();
  const history = b.locator('.community-history');
  await history.getByRole('button', { name: '定位被回复消息' }).click();
  await history.locator('[data-located]').getByText('讨论演示封面', { exact: true }).waitFor();
  await click(b, '返回全部消息');
  const locate = b.getByRole('searchbox', { name: '搜索消息或附件' });
  await locate.fill('封面采用原图');
  await b.getByText('筛选记录', { exact: true }).click();
  await b.getByLabel('发信人', { exact: true }).selectOption(f.actors.owner.id);
  const today = await b.evaluate(() => {
    const d = new Date();
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  });
  await b.getByLabel('消息日期', { exact: true }).fill(today);
  await b.getByLabel('日期范围', { exact: true }).selectOption('month');
  await b.getByLabel('消息日期', { exact: true }).fill(today.slice(0, 7));
  await click(b, '查看前后消息');
  await history.locator('[data-located]').getByText('封面采用原图', { exact: true }).waitFor();
  await history.getByText('讨论演示封面', { exact: true }).waitFor();
  assert.equal(await history.getByText('加入前的内容', { exact: true }).count(), 0);
  await click(b, '返回查找结果');
  await history.getByRole('button', { name: '查看前后消息' }).waitFor();
  assert.equal(await locate.inputValue(), '封面采用原图');
  await b.getByLabel('消息类别', { exact: true }).selectOption('file');
  await history.getByText('暂无消息', { exact: true }).waitFor();
  await b.getByLabel('消息类别', { exact: true }).selectOption('');
  await history.getByText('封面采用原图', { exact: true }).waitFor();
  await inspect(b, '聊天查找与上下文');
  log.push('回复定位、发送人及本地月份组合查找、回到前后消息与原查找位置，入群前消息不可见');
  log.push('好友双端申请与接受、建群邀请、入群前内容隔离及实时刷新回复');
  for (const [name, width, height] of [
    ['desktop', 1440, 900],
    ['tablet', 820, 1100],
    ['phone', 390, 844],
    ['landscape', 844, 390],
  ]) {
    await a.setViewportSize({ width, height });
    const dialog = a.getByRole('dialog', { name: '消息与协作' });
    await dialog.getByRole('textbox', { name: '消息内容' }).scrollIntoViewIfNeeded();
    const dims = await dialog.evaluate((el) => ({
      client: el.clientWidth,
      scroll: el.scrollWidth,
      viewport: innerWidth,
      overflow: [...el.querySelectorAll('button,input,textarea,select')]
        .filter((x) => x.checkVisibility() && x.getBoundingClientRect().width > el.clientWidth + 2)
        .map((x) => x.getAttribute('aria-label') || x.textContent),
    }));
    assert.ok(
      dims.scroll <= dims.client + 2 && dims.overflow.length === 0,
      JSON.stringify({ name, ...dims }),
    );
    const testText = '草稿 ' + name;
    await dialog.getByRole('textbox', { name: '消息内容' }).fill(testText);
    await click(dialog, '保存草稿');
    await dialog.getByText('草稿已保存', { exact: true }).waitFor();
    await a.screenshot({ path: resolve(out, '聊天-' + name + '.png') });
    views.push({ name, width, height, ...dims });
  }
  await a.setViewportSize({ width: 1440, height: 900 });
  await click(a, '社区');
  await click(a, '发布');
  await a.getByRole('textbox', { name: '标题', exact: true }).fill(workTitle);
  await a.getByRole('textbox', { name: '正文', exact: true }).fill('经过两人校对的作品说明');
  await a.locator('button[value="published"]').click();
  await a.getByRole('heading', { name: workTitle }).waitFor();
  await click(a, '分享作品卡');
  const link = await a.getByRole('textbox', { name: '作品链接' }).inputValue();
  const visitor = await browser.newContext({ locale: 'zh-CN' }),
    publicPage = await visitor.newPage();
  await publicPage.goto(link);
  await publicPage.getByRole('heading', { name: workTitle }).waitFor();
  await click(b, '社区');
  await b.getByRole('searchbox', { name: '搜索作品或社群' }).fill(workTitle);
  await b
    .getByRole('button', { name: new RegExp(workTitle) })
    .first()
    .click();
  await click(b, '赞 0');
  await b.getByRole('button', { name: '赞 1', exact: true }).waitFor();
  await b.getByRole('textbox', { name: '评论', exact: true }).fill('收到最终版');
  await click(b, '发表评论');
  await b.getByText('收到最终版', { exact: true }).waitFor();
  await inspect(b, '作品社区');
  log.push('发布作品、匿名分享卡、点赞和评论');
  await click(a, '组队');
  await click(a, '发布项目');
  for (const [name, value] of [
    ['项目名称', crewTitle],
    ['项目说明', '制作一组创作封面'],
    ['招募岗位', '设计师'],
    ['岗位条件', '交付封面文件'],
  ])
    await a.getByRole('textbox', { name, exact: true }).fill(value);
  await click(a, '发布招募');
  await a.getByRole('heading', { name: crewTitle }).waitFor();
  await click(b, '组队');
  await b.getByRole('searchbox', { name: '搜索项目或岗位' }).fill(crewTitle);
  await b
    .getByRole('button', { name: new RegExp(crewTitle) })
    .first()
    .click();
  await click(b, '报名此岗位');
  await b.getByRole('textbox', { name: '报名说明' }).fill('有封面制作经验');
  await click(b, '提交报名');
  await click(a, '发出入队邀请');
  await click(b, '确认入队');
  await click(b, '进入项目群');
  await b.getByRole('heading', { name: crewTitle }).waitFor();
  await b.getByRole('textbox', { name: '消息内容' }).fill('开始封面制作');
  await click(b, '发送');
  await b.getByText('开始封面制作', { exact: true }).waitFor();
  await a.getByText('editor · 已入队', { exact: true }).waitFor();
  await inspect(a, '项目招募');
  log.push('发布招募、双向入队、进入项目群和群内发言');
  await click(a, '我的主页');
  await a.getByRole('textbox', { name: '个人简介' }).fill('作品调色与排版');
  await click(a, '保存主页');
  await inspect(a, '个人主页');
  const qr = await a.locator('img[alt="个人名片码"]').getAttribute('src');
  await click(b, '联系人');
  await b.getByLabel('识别名片码', { exact: true }).setInputFiles({
    name: 'profile.gif',
    mimeType: 'image/gif',
    buffer: Buffer.from(qr.split(',')[1], 'base64'),
  });
  const result = b.locator('.community-list').getByRole('button', { name: 'owner', exact: true });
  await result.click();
  await b.getByText('作品调色与排版', { exact: true }).waitFor();
  await click(b, '私聊');
  await b.getByRole('textbox', { name: '消息内容' }).fill('从名片进入的私聊');
  await click(b, '发送');
  await b.getByText('从名片进入的私聊', { exact: true }).waitFor();
  await click(b, '发起通话');
  await click(b, '打开通话');
  const call = b.getByRole('dialog', { name: '通话', exact: true });
  await call.waitFor();
  assert.equal(await call.getByRole('checkbox', { name: 'owner', exact: true }).isChecked(), true);
  await call.getByRole('button', { name: '关闭窗口', exact: true }).click();
  await b.getByRole('heading', { name: 'owner', exact: true }).waitFor();
  await b.getByText('从名片进入的私聊', { exact: true }).waitFor();
  log.push('个人名片码往返识别、私聊定向通话、返回原消息');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ views, checks: log }));
} finally {
  await writeFile(
    resolve(out, 'browser.json'),
    JSON.stringify({ views, checks: log, pageErrors: errors, complete: log.length === 5 && errors.length === 0 }, null, 2),
  );
  await browser?.close();
  await web?.close();
  await f?.close();
}
