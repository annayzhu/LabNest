import { readFile } from "node:fs/promises";
import readWorkbook from "read-excel-file/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseTable, readAttachment, type Attachment } from "@/lib/copilot/side-chat-table";
import { askModel, destination, prepareDraft } from "./turn";
import { entryDate, entryRequest, localEntry } from "./entry";
import { modelPrompt, readReply } from "@/lib/copilot/side-chat";
import type { Tab } from "./Session";

const sheet = parseTable([["名称", "数量", "单位"], ["qa-private-item", 3, "mL"]], "Stock");
const attachment: Attachment = {
  file: new File(["local"], "private-name.xlsx"),
  sheets: [{ sheet: "Cover", rows: [], headers: [] }, sheet], selected: 1,
};
const inventory = destination("/inventory/new", []);

describe("New Entry from the side chat", () => {
  const command = "我想要添加一个今日的entry 是做示例仪器 Real-Time Analyzer (QA) DP 设备的demo实验";
  it("binds the request to the new Entry before the call, including from a different record", () => {
    const intent = entryRequest(command);
    const home = destination("/", [], false, !!intent);
    expect(home.page).toBe("entries");
    expect(home.route).toMatch(/^\/entries\/new\?chatDraft=[a-f\d-]{36}$/);
    expect(home.route).not.toBe(destination("/entries/old", [], true, !!intent).route);
    expect(destination("/experiments/old/edit", ["title"], false, true).page).toBe("entries");
    const input = { page: home.page, fields: home.fields, revision: "1", history: [], share: false, message: command, locale: "zh" as const };
    expect(modelPrompt(input).system).toContain("title, contentMarkdown");
    const reply = readReply({ answer: "核对", action: "form", fields: { title: "设备试用", contentMarkdown: "QA DP 演示" } }, input);
    const date = entryDate(command, new Date(2026, 11, 14, 23, 59));
    const draft = prepareDraft(reply, home, undefined, true, date);
    expect(draft?.fields).toEqual({ title: "设备试用", contentMarkdown: "QA DP 演示", occurredAt: "2026-12-14" });
    expect(draft?.route).toBe(home.route);
    expect(prepareDraft(reply, destination("/entries/old/edit", ["contentMarkdown"]), undefined, true, date)?.fields?.occurredAt).toBeUndefined();
    expect(prepareDraft(reply, destination("/entries/new", ["contentMarkdown"]), undefined, true, date)?.fields?.occurredAt).toBeUndefined();
  });
  it("uses only the supplied note for a local draft, never a question, rejected fields or an invented result", () => {
    const body = entryRequest(command)!.body;
    expect(localEntry(body, true).fields).toEqual({ title: body.slice(1), contentMarkdown: body });
    expect(entryRequest("请帮我新增一条今天的快速记录，内容是调试仪器")?.body).toBe("调试仪器");
    expect(entryRequest("Create an entry for today: equipment demo")?.body).toBe("equipment demo");
    expect(entryRequest("新建一条快速记录：-80 ℃，读数 -2.5")?.body).toBe("-80 ℃，读数 -2.5");
    expect(entryRequest("添加一个今日的entry")?.body).toBe("");
    for (const message of ["如何添加一个今日的entry", "添加一个entry是什么意思？", "添加记录怎么操作", "不要添加记录", "create an experiment", "edit my entry"]) {
      expect(entryRequest(message)).toBeUndefined();
    }
    for (const message of ["今天补记昨天的实验", "新建一条记录", "今天整理 2026-11-29 的数据", "not today"]) expect(entryDate(message)).toBeUndefined();
    expect(entryDate("today's entry", new Date(2026, 0, 1, 0, 1))).toBe("2026-01-01");
  });
  it("creates a distinct handoff for each validated Home proposal without using model URLs", () => {
    const home = destination("/", []);
    const proposal = { answer: "review", action: "form", fields: { contentMarkdown: "abc" }, target: "entries" } as const;
    const draft = prepareDraft(proposal, home, undefined, true);
    expect(draft?.route).toMatch(/^\/entries\/new\?chatDraft=/);
    expect(draft?.route).toContain(draft?.newEntryId);
    const current = destination(draft!.route, ["contentMarkdown"]);
    const followUp = prepareDraft({ action: "form", answer: "ok", fields: { contentMarkdown: "follow-up" } }, current, undefined, true);
    expect(followUp?.newEntryId).toBeUndefined();
    expect(destination(draft!.route, ["contentMarkdown"], false, true).route).not.toBe(draft!.route);
    expect(draft?.route).not.toBe(prepareDraft(proposal, home, undefined, true)?.route);
    expect(() => prepareDraft(proposal, inventory, undefined, true)).toThrow("target");
  });
});

describe("Chinese QA files", () => {
  it("recognizes the inventory sheet after an instruction sheet", async () => {
    const file = await readFile("scripts/fixtures/side-chat/库存示例.xlsx");
    const workbook = await readWorkbook(file, { trim: true });
    expect(workbook.map(sheet => sheet.sheet)).toEqual(["说明", "库存清单"]);
    const table = parseTable(workbook[1].data, workbook[1].sheet);
    const draft = prepareDraft({ action: "import", answer: "ok" }, inventory,
      { ...attachment, sheets: [attachment.sheets[0], table] }, true);
    expect(draft?.review?.mapping).toMatchObject({ 物料名称: "name", 数量: "currentQuantity", 单位: "unit", 批号: "lotNumber" });
    expect(JSON.parse(await draft!.review!.file.text())[1]).toMatchObject({ 物料名称: "试用耗材乙", 数量: "3" });
  });
  it("reproduces the group summary from the 65-row CSV", async () => {
    const csv = await readFile("scripts/fixtures/side-chat/结果示例.csv");
    const data = await readAttachment(new File([new Uint8Array(csv)], "结果示例.csv"));
    const draft = prepareDraft({ action: "analysis", groupBy: "组别", answer: "ok" },
      destination("/results/new", ["analysis", "summary"]), data, true);
    expect(draft?.fields?.analysis).toContain("缺失 0，均值 16.5");
    expect(draft?.fields?.analysis).toContain("缺失 1，均值 48.5");
    expect(draft?.fields?.summary).toContain("65 行，汇总 1 个数值指标");
  });
});

describe("Draft handoff", () => {
  it("keeps the selected physical sheet, trusts known headers first and discards duplicate guesses", async () => {
    const draft = prepareDraft({ action: "import", answer: "ok", mapping: { "名称": "currentQuantity" } }, inventory, attachment, true);
    expect(draft?.review?.mapping).toEqual({ "名称": "name", "数量": "currentQuantity", "单位": "unit" });
    expect(draft?.review?.file).not.toBe(attachment.file);
    expect(JSON.parse(await draft!.review!.file.text())).toEqual([{ "名称": "qa-private-item", "数量": "3", "单位": "mL" }]);
  });
  it("retains the template's purchase or quote designation", () => {
    const table = parseTable([["记录用途", "物料名称", "数量", "单位"], ["quote", "A", 2, "box"]]);
    const draft = prepareDraft({ action: "import", answer: "ok" }, destination("/purchases/new", []),
      { ...attachment, selected: 0, sheets: [table] }, true);
    expect(draft?.review?.mapping["记录用途"]).toBe("recordKind");
  });
  it("keeps the exact route of an open draft and never redirects to a different record", () => {
    const path = "/results/new?experiment=example&toolDraft=first";
    const target = destination(path, ["analysis", "summary"]);
    const draft = prepareDraft({ action: "analysis", answer: "ok" }, target, attachment, true);
    expect(draft?.route).toBe(path);
    expect(draft?.fields?.title).toBeUndefined();
    expect(draft?.fields?.analysis).toContain("均值 3");
    expect(destination("/results/example", [], false).fields).toEqual([]);
    expect(destination("/results/example", [], true).route).toBe("/results/example/edit");
    expect(destination("/results", []).route).not.toBe(destination("/results", []).route);
  });
  it("never silently drops row 501", () => {
    const large = { ...attachment, selected: 0, sheets: [{...sheet, rows: Array(501).fill(sheet.rows[0])}] };
    expect(() => prepareDraft({ action: "import", answer: "ok" }, inventory, large, false)).toThrow("limit");
    expect(() => prepareDraft({ action: "import", answer: "ok" }, destination("/samples/new", ["sampleTable"]), large, false)).toThrow("limit");
  });
});

describe("Model request contents", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("shares rows once and excludes earlier file content, local statistics and draft data from future history", async () => {
    const outgoing: FormData[] = [];
    vi.stubGlobal("fetch", async (_path: string, request: RequestInit) => {
      outgoing.push(request.body as FormData);
      return Response.json({ answer: "ok", action: "answer" });
    });
    const tab: Tab = { id: "t", input: "new question", attachment, lines: [
      { role: "user", text: "question", source: "private-name" },
      { role: "assistant", text: "answer", draft: { route: "/results/new", fields: { analysis: "private-analysis" } } },
      { role: "user", text: "private-input", private: true },
      { role: "assistant", text: "private-answer", private: true },
    ] };
    for (const share of [false, true, false]) await askModel({ ...tab, share }, inventory, false, "1", new AbortController().signal);
    for (const [i, body] of outgoing.entries()) {
      expect(body.has("file")).toBe(false);
      const json = String(body.get("request"));
      expect(json).not.toMatch(/private-(name|analysis|input|answer)/);
      expect(json.includes("qa-private-item")).toBe(i === 1);
      expect(JSON.parse(json).history).toHaveLength(2);
    }
  });
});
