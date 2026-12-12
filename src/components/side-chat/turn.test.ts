import { readFile } from "node:fs/promises";
import readWorkbook from "read-excel-file/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseTable, readAttachment, type Attachment } from "@/lib/copilot/side-chat-table";
import { askModel, destination, prepareDraft } from "./turn";
import type { Tab } from "./Session";

const sheet = parseTable([["名称", "数量", "单位"], ["qa-private-item", 3, "mL"]], "Stock");
const attachment: Attachment = {
  file: new File(["local"], "private-name.xlsx"),
  sheets: [{ sheet: "Cover", rows: [], headers: [] }, sheet], selected: 1,
};
const inventory = destination("/inventory/new", []);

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
