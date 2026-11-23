// Tool files and tabs (Q486–Q499) through the real pages, synthetic data only, test service only:
// BASE_URL=http://localhost:3002 TOOLS=free-plate-layout,qpcr-plate-layout node scripts/verify-tool-files.mjs
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const base = process.env.BASE_URL ?? 'http://localhost:3002';
const evidence = path.resolve(process.env.EVIDENCE_DIR ?? '.local-runtime/tool-files-tabs-20261122/evidence');
const only = process.env.TOOLS?.split(',');
await mkdir(evidence, { recursive: true });
const report = {};
const browser = await chromium.launch();

/** One edit per tool that changes its saved state, made the way a person would. `n` makes each edit distinct. */
const edits = {
  async 'free-plate-layout'(frame, n) {
    const well = frame.locator('[data-well="A1"]');
    await well.waitFor();
    await frame.locator('body').press('Escape');
    await well.click();
    await frame.locator('.parameter-input-row').filter({ hasText: '处理' }).locator('.parameter-value').fill(`合成处理-${n}`);
    await frame.locator('#applyParametersButton').click();
    await frame.locator('[data-well="A1"]', { hasText: `合成处理-${n}` }).waitFor();
  },
};
async function addSample(frame, n, box) {
  await frame.locator(box).fill(`合成样本-${n}`);
  await frame.getByRole('button', { name: /导入 1 个样本名称/ }).click();
}
edits['qpcr-plate-layout'] = (frame, n) => addSample(frame, n, 'textarea[aria-label="批量粘贴样本"]');
edits['cnv-plate-layout'] = (frame, n) => addSample(frame, n, 'textarea.bulk-input');
/** Waits until the tool shows edit `n`: a well with its value, or an input holding its sample name. */
const hasValue = (frame, value) => ({ waitFor: () => frame.locator('body').evaluate((body, text) => new Promise((resolve, reject) => {
  const started = Date.now();
  const check = () => [...body.querySelectorAll('input,textarea')].some((input) => input.value === text) ? resolve() : Date.now() - started > 20000 ? reject(new Error(`no input holds ${text}`)) : setTimeout(check, 200);
  check();
}), value) });
const shows = {
  'free-plate-layout': (frame, n) => frame.locator('[data-well="A1"]', { hasText: `合成处理-${n}` }),
  'qpcr-plate-layout': (frame, n) => hasValue(frame, `合成样本-${n}`),
  'cnv-plate-layout': (frame, n) => hasValue(frame, `合成样本-${n}`),
};

/** Synthetic instrument files that ship with the tools' own tests. */
const analysisFiles = {
  'qpcr-analysis': { file: path.join(process.env.HOME, 'Developer/labnest-tools/qPCR-analysis-studio/examples/demo-data/qpcr_single_plate_expression_demo.xlsx'), name: 'qpcr_single_plate_expression_demo', reopened: (frame) => frame.locator('svg text', { hasText: 'Treat_01' }).first(), change: (frame) => frame.locator('select:visible', { has: frame.locator('option', { hasText: 'Control_01' }) }).first().selectOption({ label: 'Control_01' }) },
  'cnv-analysis': { file: path.join(process.env.HOME, 'Developer/labnest-tools/CopyNumber_Analyzer/tests/fixtures/quantstudio-32well-deidentified.xlsx'), name: 'quantstudio-32well-deidentified', reopened: (frame) => frame.getByText('quantstudio-32well-deidentified', { exact: false }).first(), change: (frame) => frame.getByRole('button', { name: '移除文件', exact: true }).first().click() },
};

async function newContext(width = 1440, height = 900) {
  const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
  await context.addCookies([{ name: 'labnest_locale', value: 'zh', url: base }]);
  return context;
}
const activeFrame = (page) => page.frameLocator('.ln-tool-files-frames iframe:not([hidden])');
const tabNames = (page) => page.locator('.ln-tool-files-tab button[role="tab"] > span:first-child').allInnerTexts();
const dirtyCount = (page) => page.locator('.ln-tool-files-tabs .ln-tool-files-dot').count();
async function waitDirty(page, count) {
  try { await page.waitForFunction((n) => document.querySelectorAll('.ln-tool-files-tabs .ln-tool-files-dot').length === n, count, { timeout: 15000 }); }
  catch (error) {
    const state = await page.evaluate(() => [...document.querySelectorAll('.ln-tool-files-tab')].map((tab) => `${tab.innerText.trim()}${tab.dataset.active ? ' (active)' : ''}${tab.querySelector('.ln-tool-files-dot') ? ' •' : ''}`));
    const diff = await page.evaluate((toolId) => new Promise((resolve) => { const q = indexedDB.open('labnest-tool-tabs'); q.onsuccess = () => { const g = q.result.transaction('workspaces').objectStore('workspaces').get(toolId); g.onsuccess = () => resolve((g.result?.tabs ?? []).filter((t) => t.baselineText !== t.currentText).map((t) => { const a = t.baselineText ?? '', b = t.currentText ?? ''; let i = 0; while (a[i] === b[i]) i += 1; return { name: t.name, at: i, saved: a.slice(Math.max(0, i - 120), i + 120), now: b.slice(Math.max(0, i - 120), i + 120) }; })); }; }), new URL(page.url()).pathname.split('/').pop());
    throw new Error(`expected ${count} unsaved tab(s), tabs: ${JSON.stringify(state)}\n${JSON.stringify(diff, null, 1)}\n${error.message}`);
  }
}
async function answer(page, label) {
  const dialog = page.getByRole('dialog').last();
  await dialog.getByRole('button', { name: label, exact: true }).click();
}
async function saveAs(page, name) {
  await page.getByRole('button', { name: '保存', exact: true }).first().click();
  const dialog = page.getByRole('dialog').last();
  await dialog.locator('input').fill(name);
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('status').filter({ hasText: `已保存「${name}」` }).waitFor();
}

for (const toolId of Object.keys(edits).filter((id) => !only || only.includes(id))) {
  const result = report[toolId] = {};
  const stamp = Date.now().toString(36);
  const context = await newContext();
  const page = await context.newPage();
  await page.goto(`${base}/tools/${toolId}`);
  await page.locator('.ln-tool-files-tab').first().waitFor();
  const edit = edits[toolId];

  // 1. First tab: edit → unsaved dot → save with a name → dot gone.
  await edit(activeFrame(page), 1);
  await waitDirty(page, 1);
  const first = `合成文件A-${stamp}`;
  await saveAs(page, first);
  result.savedFirst = { tabs: await tabNames(page), dirty: await dirtyCount(page) };
  assert.equal(result.savedFirst.dirty, 0);

  // 2. A second tab is independent; saving it keeps the first in the list.
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ln-tool-files-tab').length === 2);
  await edit(activeFrame(page), 2);
  const second = `合成文件B-${stamp}`;
  await saveAs(page, second);
  await page.getByRole('button', { name: '打开', exact: true }).click();
  const list = page.getByRole('dialog');
  await list.getByText(first).waitFor();
  result.list = await list.locator('.ln-tool-files-row-open strong').allInnerTexts();
  assert.ok(result.list.includes(first) && result.list.includes(second));
  await page.screenshot({ path: path.join(evidence, `${toolId}-list-1440.png`) });
  await list.getByRole('button', { name: '关闭' }).click();

  // 3. Closing an unsaved tab asks; Cancel keeps it, Don't save closes it, and the saved file is unchanged.
  await edit(activeFrame(page), 3);
  await waitDirty(page, 1);
  await page.locator('.ln-tool-files-tab[data-active] .ln-tool-files-close').click();
  await answer(page, '取消');
  assert.equal((await tabNames(page)).length, 2);
  await page.locator('.ln-tool-files-tab[data-active] .ln-tool-files-close').click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(evidence, `${toolId}-close-prompt-1440.png`) });
  await answer(page, '不保存');
  await page.waitForFunction(() => document.querySelectorAll('.ln-tool-files-tab').length === 1);

  // 4. Reopen the second file from the list: it shows what was saved (edit 2), not the discarded edit 3.
  await page.getByRole('button', { name: '打开', exact: true }).click();
  await page.getByRole('dialog').getByText(second).click();
  await page.waitForFunction(() => document.querySelectorAll('.ln-tool-files-tab').length === 2);
  await shows[toolId](activeFrame(page), 2).waitFor();
  result.reopened = true;

  // 5. Unsaved work survives a reload; Save on close writes it.
  await edit(activeFrame(page), 4);
  await waitDirty(page, 1);
  await page.waitForTimeout(600);
  page.on('dialog', (dialog) => dialog.accept());
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('.ln-tool-files-tab').length === 2);
  await waitDirty(page, 1);
  await shows[toolId](activeFrame(page), 4).waitFor();
  result.recovered = { tabs: await tabNames(page), dirty: await dirtyCount(page) };
  await page.locator('.ln-tool-files-tab[data-active] .ln-tool-files-close').click();
  await answer(page, '保存');
  await page.waitForFunction(() => document.querySelectorAll('.ln-tool-files-tab').length === 1);

  // 6. Download, then open the downloaded file in a new tab.
  const download = page.waitForEvent('download');
  await page.locator('.ln-tool-files-menu > summary').click();
  await page.getByRole('button', { name: '下载文件' }).click();
  const file = await download;
  const saved = path.join(evidence, file.suggestedFilename());
  await file.saveAs(saved);
  result.download = { name: file.suggestedFilename(), format: JSON.parse(await readFile(saved, 'utf8')).format };
  assert.match(result.download.name, new RegExp(`\\.labnest\\.json$`));
  await page.locator('.ln-tool-files-menu > summary').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '打开文件…' }).click();
  await (await chooser).setFiles(saved);
  await page.waitForFunction(() => document.querySelectorAll('.ln-tool-files-tab').length === 2);
  await shows[toolId](activeFrame(page), 1).waitFor();
  result.openedDownload = true;

  // 7. ⌘S inside the tool saves the active tab.
  await edit(activeFrame(page), 5);
  await waitDirty(page, 1);
  await activeFrame(page).locator('body').press('Meta+s');
  const dialog = page.getByRole('dialog').last();
  await dialog.locator('input').fill(`合成文件C-${stamp}`);
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await waitDirty(page, 0);
  result.shortcutSaved = true;

  // 8. The tab limit says why.
  for (let index = (await tabNames(page)).length; index < 8; index += 1) await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.getByRole('button', { name: '新建', exact: true }).click();
  result.limit = await page.getByRole('dialog').last().getByRole('heading').innerText();
  assert.match(result.limit, /最多同时打开 8 个标签/);
  await answer(page, '知道了');

  // Screens at three sizes with many tabs, measured.
  for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(500);
    result[`layout-${width}`] = await page.evaluate(() => {
      const bar = document.querySelector('.ln-tool-files-bar').getBoundingClientRect();
      const frame = document.querySelector('.ln-tool-files-frames').getBoundingClientRect();
      const sizes = [...document.querySelectorAll('.ln-tool-files-bar *')].filter((el) => el.childNodes.length && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())).map((el) => parseFloat(getComputedStyle(el).fontSize));
      return { barHeight: Math.round(bar.height), frameHeight: Math.round(frame.height), minFont: Math.min(...sizes), pageScrollX: document.documentElement.scrollWidth > innerWidth + 1 };
    });
    await page.screenshot({ path: path.join(evidence, `${toolId}-tabs-${width}.png`) });
  }
  await context.close();
}

// Analysis tools: the instrument file and its analysis come back from a saved file, a reload and a download.
for (const [toolId, data] of Object.entries(analysisFiles).filter(([id]) => !only || only.includes(id))) {
  const result = report[toolId] = {};
  const stamp = Date.now().toString(36);
  const context = await newContext();
  const page = await context.newPage();
  await page.goto(`${base}/tools/${toolId}`);
  await page.locator('.ln-tool-files-tab').first().waitFor();
  const frame = () => activeFrame(page);
  const named = () => frame().getByText(data.name, { exact: false }).first();
  const restored = () => data.reopened(frame());
  await frame().locator('input[type=file]').first().setInputFiles(data.file);
  await named().waitFor();
  console.error(toolId, 'uploaded');
  await waitDirty(page, 1);
  const name = `合成分析-${stamp}`;
  await saveAs(page, name);
  result.saved = { dirty: await dirtyCount(page) };
  // Closing a saved tab asks nothing; the file opens again from the list with its data.
  await page.locator('.ln-tool-files-tab[data-active] .ln-tool-files-close').click();
  await page.waitForFunction((n) => document.querySelector('.ln-tool-files-tab button[role="tab"]')?.innerText.trim() !== n, name);
  await page.getByRole('button', { name: '打开', exact: true }).click();
  await page.getByRole('dialog').getByText(name).click();
  console.error(toolId, 'reopening');
  await page.waitForTimeout(3000);
  await page.screenshot({ path: path.join(evidence, `${toolId}-reopen-debug.png`) });
  await restored().waitFor();
  result.reopened = true;
  await page.screenshot({ path: path.join(evidence, `${toolId}-reopened-1440.png`) });
  // Removing the file is an unsaved change that survives a reload; closing then asks, and "Don't save" keeps the file as saved.
  await data.change(frame());
  await waitDirty(page, 1);
  await page.waitForTimeout(600);
  page.on('dialog', (dialog) => dialog.accept());
  await page.reload();
  await waitDirty(page, 1);
  result.recoveredUnsaved = true;
  await page.locator('.ln-tool-files-tab[data-active] .ln-tool-files-close').click();
  await answer(page, '不保存');
  await page.getByRole('button', { name: '打开', exact: true }).click();
  await page.getByRole('dialog').getByText(name).click();
  await restored().waitFor();
  // Download and open the download.
  const download = page.waitForEvent('download');
  await page.locator('.ln-tool-files-menu > summary').click();
  await page.getByRole('button', { name: '下载文件' }).click();
  const file = await download;
  const saved = path.join(evidence, file.suggestedFilename());
  await file.saveAs(saved);
  result.download = { name: file.suggestedFilename(), bytes: (await readFile(saved)).length };
  await page.locator('.ln-tool-files-tab[data-active] .ln-tool-files-close').click();
  await page.locator('.ln-tool-files-menu > summary').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '打开文件…' }).click();
  await (await chooser).setFiles(saved);
  await restored().waitFor();
  result.openedDownload = true;
  for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(evidence, `${toolId}-tabs-${width}.png`) });
  }
  await context.close();
}

// In a record (Q498): a new CNV planning output starts from a saved file, and the work is kept as a file again.
if (!only || only.includes('record')) {
  const result = report.record = {};
  const context = await newContext(1366, 768);
  const page = await context.newPage();
  await page.goto(`${base}/experiments`);
  const hrefs = await page.locator('a[href^="/experiments/"]').evaluateAll((links) => [...new Set(links.map((link) => link.getAttribute('href')).filter((href) => /^\/experiments\/(?!new|import|export)[^/]+$/.test(href)))]);
  let opened = false;
  for (const href of hrefs) {
    await page.goto(`${base}${href}/edit`);
    if (await page.locator('.tiptap').filter({ visible: true }).first().waitFor({ timeout: 6000 }).then(() => true, () => false)) { result.experiment = href; opened = true; break; }
  }
  assert.ok(opened, 'an editable test experiment');
  await page.locator('.tiptap p:not(.tool-output p)').filter({ visible: true }).last().click();
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await page.keyboard.type('/cnv');
  await page.getByRole('option', { name: /^CNV 排板/ }).first().click();
  const workspace = page.locator('.tool-record-workspace');
  const start = workspace.getByRole('combobox', { name: '从已保存文件开始' });
  await start.waitFor({ timeout: 30000 });
  const option = (await start.locator('option').allInnerTexts()).find((text) => text.startsWith('合成文件A-'));
  assert.ok(option, 'a saved CNV planning file is offered');
  await start.selectOption({ label: option });
  await hasValue(page.frameLocator('.tool-record-workspace iframe'), '合成样本-1').waitFor();
  result.startedFrom = option;
  await workspace.getByRole('button', { name: '另存为文件' }).click();
  const name = `合成记录另存-${Date.now().toString(36)}`;
  await workspace.getByRole('textbox', { name: '文件名称' }).fill(name);
  await workspace.locator('.record-tool-files-name').getByRole('button', { name: '保存', exact: true }).click();
  await workspace.getByRole('status').filter({ hasText: `已另存为「${name}」` }).waitFor();
  result.savedAs = name;
  await page.screenshot({ path: path.join(evidence, 'record-start-from-file-1366.png') });
  const listed = await (await fetch(`${base}/api/tool-files?toolId=cnv-plate-layout`)).json();
  assert.ok(listed.files.some((file) => file.name === name));
  await context.close();
}

// Plasmid workbench (Q495): the open tabs go into one workspace file and come back from it.
if (!only || only.includes('plasmid-workbench')) {
  const result = report['plasmid-workbench'] = {};
  const context = await newContext();
  const page = await context.newPage();
  await page.goto(`${base}/tools/plasmid`);
  const samples = 'src/lib/plasmid/test-samples/files/';
  await page.locator('input[type=file][multiple]').first().setInputFiles([samples + 'A01-construct.gb', samples + 'A16-read-origin.ab1']);
  const tabs = () => page.locator('.ln-pw-doc-tab button[role="tab"] > span:first-of-type').allInnerTexts();
  const dots = () => page.locator('.ln-pw-doc-strip .ln-pw-doc-dot').count();
  const completeness = page.locator('select:visible', { has: page.locator('option', { hasText: '已知全长' }) }).first();
  await completeness.waitFor();
  assert.equal(await dots(), 0, 'opening files is not a change');
  await completeness.selectOption({ label: '已知全长' });
  await page.waitForFunction(() => document.querySelectorAll('.ln-pw-doc-strip .ln-pw-doc-dot').length === 1);
  const menu = async (item) => { await page.locator('.ln-pw-doc-menu > summary').click(); await page.getByRole('button', { name: item, exact: true }).click(); };
  const name = `合成工作区-${Date.now().toString(36)}`;
  await menu('保存工作区…');
  await page.getByRole('dialog').last().locator('input').fill(name);
  await page.getByRole('dialog').last().getByRole('button', { name: '保存', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ln-pw-doc-strip .ln-pw-doc-dot').length === 0);
  result.saved = { tabs: await tabs() };
  // A further change, then closing asks; Cancel keeps the tab, Don't save closes it.
  await completeness.selectOption({ label: '局部片段' });
  await page.waitForFunction(() => document.querySelectorAll('.ln-pw-doc-strip .ln-pw-doc-dot').length === 1);
  await page.locator('.ln-pw-doc-tab[data-active] .ln-pw-doc-close').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(evidence, 'plasmid-close-prompt-1440.png') });
  await answer(page, '取消');
  assert.equal((await tabs()).length, 2);
  await page.locator('.ln-pw-doc-tab[data-active] .ln-pw-doc-close').click();
  await answer(page, '不保存');
  await page.waitForFunction(() => document.querySelectorAll('.ln-pw-doc-tab').length === 1);
  // Opening the saved workspace brings both tabs back, with what was saved (已知全长).
  await menu('打开已保存的工作区…');
  await page.getByRole('dialog').getByText(name).click();
  await page.waitForFunction(() => document.querySelectorAll('.ln-pw-doc-tab').length === 2);
  await page.locator('.ln-pw-doc-tab button[role="tab"]', { hasText: 'SIM-A01' }).click();
  assert.equal(await completeness.evaluate((select) => select.selectedOptions[0].text), '已知全长');
  result.reopened = { tabs: await tabs(), dirty: await dots() };
  assert.equal(result.reopened.dirty, 0);
  // Download, close everything, open the download.
  const download = page.waitForEvent('download');
  await menu('下载工作区文件');
  const file = await download;
  const saved = path.join(evidence, file.suggestedFilename());
  await file.saveAs(saved);
  result.download = { name: file.suggestedFilename(), bytes: (await readFile(saved)).length };
  await page.locator('.ln-pw-doc-menu > summary').click();
  await page.getByRole('button', { name: '关闭全部标签' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ln-pw-doc-tab').length === 0);
  const chooser = page.waitForEvent('filechooser');
  await menu('打开工作区文件…');
  await (await chooser).setFiles(saved);
  await page.waitForFunction(() => document.querySelectorAll('.ln-pw-doc-tab').length === 2);
  result.openedDownload = { tabs: await tabs() };
  for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(evidence, `plasmid-workspace-${width}.png`) });
  }
  await context.close();
}

await writeFile(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2) + '\n');
await browser.close();
console.log(JSON.stringify(report, null, 2));
