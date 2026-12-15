import { readFile } from "node:fs/promises";
import readWorkbook from "read-excel-file/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chatRequest, readReply } from "@/lib/copilot/side-chat";
import { readAttachment } from "@/lib/copilot/side-chat-table";
import { entryDate, entryRequest } from "./entry";
import { pages } from "./labels";
import { chatPrompts, missingPromptSlot } from "./prompts";
import { askModel, destination, prepareDraft } from "./turn";

// Browser workbook parsing needs a DOM. Use the library's Node reader for the
// same fixture, exercising sheet selection and the request layer unchanged.
vi.mock("read-excel-file/browser", () => ({
  default: async (file: File) => readWorkbook(Buffer.from(await file.arrayBuffer()), { trim: true }),
}));

describe.each([true, false])("chat prompts (zh=%s)", zh => {
  it("offers distinct, localized suggestions with at most one editable slot", () => {
    for (const path of ["/", "/another-page", ...Object.keys(pages).map(page => "/" + page)]) {
      for (const mode of ["local", "message", "table", "file"] as const) {
        const prompts = chatPrompts(path, zh, mode);
        expect(new Set(prompts.map(p => p.label)).size).toBe(3);
        for (const { label, text, slot } of prompts) {
          expect(/[\u4e00-\u9fff]/.test(label)).toBe(zh);
          expect(/[\u4e00-\u9fff]/.test(text)).toBe(zh);
          expect(text.replace(slot ?? "", "")).not.toMatch(/[【】\[\]]/);
        }
      }
    }
  });

  it("can draft every offline suggestion as an entry with today's date", () => {
    for (const path of ["/", "/entries/abc", "/inventory/new", "/results", "/purchases", "/samples/new"]) {
      for (const {slot, text} of chatPrompts(path, zh, "local")) {
        expect(slot).toBeTruthy();
        const message = text.replace(slot!, "Model QA");
        expect(entryRequest(message)?.body).toContain("Model QA");
        expect(entryDate(message, new Date(2026, 11, 14, 23, 59))).toBe("2026-12-14");
      }
    }
  });

  it("blocks unfilled slots only for inserted templates, including a deleted slot", () => {
    for (const prompt of chatPrompts("/entries", zh, "local")) {
      expect(missingPromptSlot(prompt, prompt.text)).toBe(prompt.slot);
      expect(missingPromptSlot(prompt, prompt.text.replace(prompt.slot!, " "))).toBe(prompt.slot);
      expect(missingPromptSlot(prompt, prompt.text.replace(prompt.slot!, "Model QA"))).toBeUndefined();
      expect(missingPromptSlot(undefined, prompt.text)).toBeUndefined();
    }
  });

  it("offers the device demo on entry pages and switches to suitable tasks for attachments", () => {
    const demo = chatPrompts("/entries/test", zh, "message")[1];
    expect(entryRequest(demo.text.replace(demo.slot!, "Model QA"))?.body).toContain("Model QA");
    const inventory = chatPrompts("/inventory/new", zh, "table", true);
    expect(inventory[0].label).toBe(zh ? "批量入库" : "Draft a stock import");
    expect(inventory[0].slot).toBeUndefined();
    const result = chatPrompts("/results/new", zh, "table", true);
    expect(result[1].slot).toBe(zh ? "【分组列名】" : "[column name]");
    expect(chatPrompts("/results/import", zh, "table", true)).not.toEqual(result);
    expect(chatPrompts("/samples/test", zh, "table")).not.toEqual(chatPrompts("/samples/new", zh, "table", true));
    expect(chatPrompts("/inventory/new", zh, "file")).not.toEqual(inventory);
  });
});

describe("spreadsheet prompts", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(["库存示例.xlsx", "结果示例.csv"])("prepares %s without sending original rows", async name => {
    const bytes = await readFile("scripts/fixtures/side-chat/" + name);
    const attachment = await readAttachment(new File([new Uint8Array(bytes)], name));
    const stock = name.endsWith(".xlsx");
    const path = stock ? "/inventory/new" : "/results/new";
    const target = destination(path, stock ? [] : ["summary", "analysis"]);
    const prompt = chatPrompts(path, true, "table", true)[stock ? 0 : 1];
    const input = prompt.slot ? prompt.text.replace(prompt.slot, "组别") : prompt.text;
    vi.stubGlobal("fetch", async (_path: string, request: RequestInit) => {
      const body = request.body as FormData;
      expect(body.has("file")).toBe(false);
      const parsed = chatRequest.parse(JSON.parse(String(body.get("request"))));
      expect(parsed.message).toBe(input);
      expect(parsed.raw).toBeUndefined();
      expect(parsed.share).toBe(false);
      expect(parsed.table?.count).toBe(stock ? 2 : 65);
      const reply = stock ? { action: "import", answer: "ok" }
        : { action: "analysis", answer: "ok", groupBy: "组别", measures: ["读数"] };
      return Response.json(readReply(reply, parsed));
    });
    const reply = await askModel({ id: "qa", input, prompt, attachment, lines: [] }, target, true, "1", new AbortController().signal);
    const draft = prepareDraft(reply, target, attachment, true);
    expect(draft?.route).toBe(path);
    if (stock) {
      expect(draft?.review?.mapping).toMatchObject({ 物料名称: "name", 数量: "currentQuantity", 单位: "unit" });
      expect(JSON.parse(await draft!.review!.file.text())).toHaveLength(2);
    } else {
      expect(draft?.fields?.analysis).toContain("均值 16.5");
      expect(draft?.fields?.analysis).toContain("均值 48.5");
    }
  });
});
