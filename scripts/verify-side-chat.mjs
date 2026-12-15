/**
 * Browser checks for a fresh local QA instance. Requires the app's isolated test environment.
 * Run with node scripts/verify-side-chat.mjs after starting the test server on 127.0.0.1:3002.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import pg from "pg";
import writeXlsxFile from "write-excel-file/node";

const url = new URL(process.env.DATABASE_URL ?? "");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, "55439");
assert.equal(url.pathname, "/labnest_sidechat_test");
assert.equal(url.username, "sidechat");
assert.match(process.env.LABNEST_AI_ENCRYPTION_KEY ?? "", /^[0-9a-f]{64}$/i);
const base = "http://127.0.0.1:3002";
const qa = "artifacts/sidechat";
await mkdir(qa, { recursive: true });
const db = new pg.Client({ connectionString: url.toString() });
const run = randomUUID().slice(0, 8);
const pid = "synthetic-sidechat-" + run;
const key = Buffer.from(process.env.LABNEST_AI_ENCRYPTION_KEY, "hex");
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", key, iv);
const token = randomUUID();
const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
const secret = ["v1", ...[iv, cipher.getAuthTag(), encrypted].map(b => b.toString("base64"))].join(":");
const seen = [];
const entryMessage = "我想要添加一个今日的entry 是做示例仪器 Model QA 设备的demo实验";
const malformedEntry = "新建一条今日的快速记录，内容是测试设备校准";
const fake = createServer(async (req, res) => {
  if (req.headers.authorization !== "Bearer " + token) { res.writeHead(403).end(); return; }
  let body = "";
  for await (const chunk of req) body += chunk;
  const msg = JSON.parse(JSON.parse(body).messages.at(-1).content);
  seen.push(msg);
  let answer = { answer: "Synthetic answer " + seen.length, action: "answer" };
  if (msg.message === entryMessage) answer = {
    answer: "请核对仪器演示记录。", action: "form", fields: { title: "Model QA 演示实验", contentMarkdown: "示例仪器 Model QA 设备演示。" },
  };
  if (msg.message === malformedEntry) answer = {
    answer: "untrusted", action: "form", fields: { title: "untrusted", recordStatus: "submitted" },
  };
  if (msg.message === "Prepare the items in this table for stock registration and row-by-row review.") {
    answer = { answer: "Stock draft", action: "import", mapping: { MaterialXYZ: "name", CountXYZ: "currentQuantity", UOM: "unit" } };
  }
  if (msg.message === "Use group to group measurements and draft results for each group.") {
    answer = { answer: "Result draft", action: "analysis", groupBy: "group", measures: ["signal"], fields: { analysis: "invented 9999" } };
  }
  if (msg.message === "draft a project") answer = { action: "form", answer: "Project draft", fields: { name: "Synthetic " + run, description: "Example text" } };
  if (msg.message === "wait") await new Promise(resolve => setTimeout(resolve, 1200));
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ model: "local-verification", choices: [{ message: { content: JSON.stringify(answer) } }] }));
});

let browser, page, configured = false;
const checks = [];
const count = async (name, where = "", params = []) => Number((await db.query('SELECT COUNT(*) AS n FROM "' + name + '" ' + where, params)).rows[0].n);
const sizes = [[1366,768],[1440,900],[1920,1080],[834,1112],[390,844]];
async function screens(label) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({width, height});
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(200);
    const metrics = await page.locator(".ln-side-chat").evaluate(panel => {
      const visible = Array.from(panel.querySelectorAll("*")).filter(el => el.getClientRects().length && Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim()));
      const rect = panel.getBoundingClientRect();
      const main = document.querySelector(".app-shell-main").getBoundingClientRect();
      return { width: rect.width, height: rect.height, overflow: panel.scrollWidth-panel.clientWidth, overlap: main.right-rect.left,
        minFont: Math.min(...visible.map(e=>parseFloat(getComputedStyle(e).fontSize))),
        pageOverflow: document.documentElement.scrollWidth - innerWidth };
    });
    checks.push({ label, width, height, metrics });
    await page.screenshot({ path: qa + "/" + label + "-" + width + ".png", animations: "disabled" });
    assert(metrics.minFont >= 12);
    assert(metrics.overflow <= 1 && metrics.pageOverflow <= 1);
    if (width >= 1100) assert(metrics.overlap < 2);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
const btn = name => page.getByRole("button", {name, exact: true});
const panel = () => page.locator(".ln-side-chat");
async function choosePrompt(label, replacement) {
  const requests = seen.length;
  const composer = panel().getByRole("textbox", {name:"Message"});
  await panel().getByRole("group", { name: "Prompt suggestions" }).getByRole("button", { name: label }).click();
  if (replacement) {
    assert(await btn("Send").isDisabled());
    await page.waitForFunction(() => {
      const field = document.activeElement;
      return field instanceof HTMLTextAreaElement && field.selectionEnd > field.selectionStart;
    });
    await page.keyboard.press("Enter");
    assert(await btn("Send").isDisabled());
    await page.keyboard.insertText(replacement);
    assert((await composer.inputValue()).includes(replacement));
  }
  assert(await btn("Send").isEnabled());
  assert.equal(seen.length, requests);
  return composer;
}
async function open(path) {
  await page.goto(base + path);
  await page.locator(".ln-ai-trigger:visible").click();
  await panel().waitFor();
}
async function message(text) {
  await panel().locator("textarea").fill(text);
  await btn("Send").click();
}
async function drop(fileName, buffer) {
  const transfer = await page.evaluateHandle(({ name, bytes }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(bytes)], name));
    return transfer;
  }, { name: fileName, bytes: Array.from(buffer) });
  for (const type of ["dragenter", "dragover", "drop"]) await panel().dispatchEvent(type, {dataTransfer: transfer});
  await transfer.dispose();
  await panel().locator(".ln-chat-file").waitFor();
}
try {
  await db.connect();
  assert.equal(await count("AIProvider"), 0, "A dedicated QA database without configured providers is required");
  assert.equal(await count("AISettings", 'WHERE id=$1 AND NOT enabled AND NOT "attachmentsEnabled" AND "defaultProviderId" IS NULL', ["default"]), 1);
  await new Promise((resolve, reject) => fake.once("error", reject).listen(0, "127.0.0.1", resolve));
  const remote = "http://127.0.0.1:" + fake.address().port + "/v1";
  await db.query('INSERT INTO "AIProvider" (id,name,type,"baseUrl","apiKeyEncrypted","defaultModel",enabled,"updatedAt") VALUES ($1,$2,$3,$4,$5,$6,true,NOW())',
    [pid,"Local test double","openai_compatible",remote,secret,"local-verification"]);
  await db.query('UPDATE "AISettings" SET enabled=true,"defaultProviderId"=$2,"attachmentsEnabled"=true,"updatedAt"=NOW() WHERE id=$1', ["default",pid]);
  configured = true;
  await db.query('INSERT INTO "Experiment" (id,"runCode",title,"updatedAt") VALUES ($1,$2,$3,NOW())', [pid,"EXP-"+run,"Synthetic run"]);
  await db.query('INSERT INTO "ResultTypeDefinition" (id,key,label,"updatedAt") VALUES ($1,$2,$3,NOW())', [pid,pid,"Synthetic measure " + run]);
  const settings = await (await fetch(base + "/api/ai/settings")).json();
  assert.equal(settings.defaultProviderId, pid, "The server is not using this test database");
  browser = process.env.LABNEST_TEST_BROWSER === "docker"
    ? await chromium.connect("ws://127.0.0.1:55440/sidechat", { exposeNetwork: "<loopback>" })
    : await chromium.launch();
  page = await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(18000);
  page.on("pageerror", error => console.error(error.message));
  page.on("response", response => {
    if (response.status() >= 400) console.error("Error", response.status(), response.url().split("?")[0]);
  });
  await page.context().addCookies([{ url:base, name:"labnest_locale", value:"en" }]);
  await page.addInitScript(() => localStorage.setItem("labnest.locale","en"));
  const exceptions = [];
  page.on("pageerror", e => exceptions.push(String(e)));
  await open("/");
  const promptInput = await choosePrompt("Log today's work", "instrument demo");
  assert.equal(await promptInput.inputValue(), "Create an entry for today: instrument demo");
  assert.equal(seen.length, 0);
  await promptInput.fill("");
  const entriesBefore = await count("Entry");
  const localDay = await page.evaluate(() => new Intl.DateTimeFormat("sv-SE").format(new Date()));
  await message(malformedEntry);
  await panel().getByText(/model reply was invalid/i).waitFor();
  await panel().getByText("Prompt suggestions", {exact:true}).click();
  await panel().getByRole("button", { name: "Log today's work" }).waitFor();
  assert.equal(seen.at(-1).page, "entries");
  assert.equal(await panel().getByText(/untrusted/).count(), 0);
  await btn("New chat").click();
  await message(entryMessage);
  await panel().getByRole("link", { name: "Open and fill new entry" }).click();
  await panel().getByText(/Inserted. Use the page to save/).waitFor();
  assert.equal(seen.at(-1).page, "entries");
  assert.equal(new URL(page.url()).pathname, "/entries/new");
  assert(!page.url().includes("Model"));
  assert.equal(await page.locator('main input[aria-label="Entry title"]').inputValue(), "Model QA 演示实验");
  assert.equal(await page.locator('main input[type="date"]').inputValue(), localDay);
  assert.equal(await page.locator('main [contenteditable="true"]').getByText("示例仪器 Model QA 设备演示。", { exact: true }).count(), 1);
  await screens("entry");
  assert.equal(await count("Entry"), entriesBefore);
  await page.locator('main input[aria-label="Entry title"]').fill("Reviewed " + run);
  await btn("Save Entry").click();
  await page.waitForURL(u => /^\/entries\/[^/]+$/.test(u.pathname) && !u.pathname.endsWith("/new"));
  assert.equal(await count("Entry"), entriesBefore + 1);
  const saved = await db.query('SELECT title,body,"eventTimePrecision","occurredAt"::text AS stamp FROM "Entry" WHERE id=$1',[new URL(page.url()).pathname.split("/").pop()]);
  assert.equal(saved.rows[0].title, "Reviewed " + run);
  assert.equal(saved.rows[0].body, "示例仪器 Model QA 设备演示。");
  assert.equal(saved.rows[0].eventTimePrecision, "date");
  assert.equal(saved.rows[0].stamp.slice(0, 10), localDay);
  await open("/inventory/new");
  await screens("empty");
  const names = ["synthetic-first-" + run, "synthetic-last-" + run];
  const data = [["MaterialXYZ","CountXYZ","UOM"],[names[0],2,"mL"],[names[1],3,"mL"]].map(row => row.map(value => ({value, type: typeof value === "string" ? String : Number})));
  const file = await writeXlsxFile([{ sheet: "Stock", data }]).toBuffer();
  const before = await count("InventoryItem");
  await drop("synthetic-stock-long-name-" + run.repeat(5) + ".xlsx",file);
  await choosePrompt("Draft a stock import");
  assert(!(await panel().getByRole("checkbox").isChecked()));
  await btn("Send").click();
  await btn("Review rows on page").click();
  assert(!JSON.stringify(seen.at(-1)).includes(names[0]));
  await btn("Import 2 records").waitFor();
  await btn("Cancel preview and return").click();
  await btn("Review rows on page").click();
  await btn("Import 2 records").waitFor();
  assert.equal(await count("InventoryItem"), before);
  await screens("review");
  await btn("Import 2 records").click();
  await page.waitForURL(u => u.pathname !== "/inventory/new");
  assert.equal(await count("InventoryItem"),before+2);
  const lots = await db.query('SELECT name,"currentQuantity" FROM "InventoryItem" WHERE name = ANY($1) ORDER BY name',[names]);
  assert.deepEqual(lots.rows.map(row => Number(row.currentQuantity)),[2,3]);
  assert.equal(await panel().getByText("Stock draft",{exact:true}).count(),1);
  await btn("New chat").click();
  await message("question");
  await panel().getByText(/Synthetic answer/).waitFor();
  assert.equal(seen.at(-1).history.length,0);
  await message("next question");
  await panel().locator(".ln-chat-messages .is-assistant").nth(1).waitFor();
  assert.equal(seen.at(-1).history.length,2);
  await btn("Collapse chat").click();
  await page.locator(".ln-ai-trigger:visible").click();
  await panel().getByText("next question",{exact:true}).waitFor();
  await message("wait");
  await btn("Stop").click();
  await panel().locator('[role="tab"][aria-selected="true"] + button').click();
  await panel().getByText("Stock draft",{exact:true}).waitFor();
  await page.waitForTimeout(1500);
  assert.equal(await panel().getByText("next question",{exact:true}).count(),0);
  await open("/results/new?experiment=" + pid);
  assert.equal(await panel().locator('[role="tab"]').count(),1);
  const csv = ["sample_id,group,signal",...Array.from({length:64},(_,i)=>[10000+i,i<32?"A":"B",i+1].join(",")),"10064,B,NA"].join("\n");
  await drop("synthetic.csv",Buffer.from(csv));
  await choosePrompt("Group results", "group");
  assert(!(await panel().getByRole("checkbox").isChecked()));
  await btn("Send").click();
  await btn("Fill this page").click();
  assert.equal(seen.at(-1).table.count,65);
  assert(!("fileContent" in seen.at(-1)));
  await page.waitForFunction(() => document.querySelector('input[name="contentJson"]')?.value.includes("48.5"));
  const result = await page.locator('input[name="contentJson"]').inputValue();
  assert(result.includes("16.5") && result.includes("missing 1") && !result.includes("9999"));
  assert.equal(await count("Result",'WHERE "experimentId"=$1',[pid]),0);
  const body = page.locator('.ln-scientific-section[data-section-key="analysis"]');
  const statistic = body.getByText(/mean 48\.5/);
  await statistic.waitFor();
  await statistic.click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(" Reviewed.");
  await page.waitForFunction(() => document.querySelector('input[name="contentJson"]')?.value.includes("Reviewed."));
  await screens("results");
  const draftId = new URL(page.url()).searchParams.get("toolDraft");
  assert(draftId);
  assert.equal(await count("ToolWorkflowDraft",'WHERE id=$1',[draftId]),0);
  assert.equal(await count("Result",'WHERE "experimentId"=$1',[pid]),0);
  await btn("Save Result").click();
  await page.waitForURL(u => /^\/results\/[^/]+$/.test(u.pathname) && !u.pathname.endsWith("new"));
  assert.equal(await count("Result",'WHERE "experimentId"=$1',[pid]),1);
  assert(JSON.stringify((await db.query('SELECT "contentJson" FROM "Result" WHERE "experimentId"=$1',[pid])).rows).includes("48.5"));
  await page.getByText(/Reviewed\./).first().waitFor();
  await open("/projects/new");
  await drop("note.txt",Buffer.from("Only-with-consent-831"));
  await panel().locator("textarea").fill("read file");
  assert(await btn("Send").isDisabled());
  await panel().locator('input[type="checkbox"]').check();
  await btn("Send").click();
  await panel().getByText(/Synthetic answer/).waitFor();
  assert.equal(seen.at(-1).fileContent,"Only-with-consent-831");
  assert(!await panel().locator('input[type="checkbox"]').isChecked());
  await btn("Remove file").click();
  await message("draft a project");
  await btn("Fill this page").click();
  assert.equal(await page.locator('main input[name="name"]').inputValue(),"Synthetic "+run);
  assert.equal(seen.at(-1).history.length,0);
  assert.deepEqual(exceptions,[]);
  console.log("Browser checks passed", checks.length, "layouts");
} catch (error) {
  if (page) await page.screenshot({path: qa + "/failure.png"}).catch(()=>{});
  throw error;
} finally {
  await writeFile(qa + "/metrics.json", JSON.stringify(checks,null,2));
  await browser?.close();
  if (configured) {
    await db.query('UPDATE "AISettings" SET enabled=false,"defaultProviderId"=NULL,"attachmentsEnabled"=false,"updatedAt"=NOW() WHERE "defaultProviderId"=$1',[pid]);
    await db.query('DELETE FROM "AIProvider" WHERE id=$1',[pid]);
  }
  fake.close();
  await db.end();
}
