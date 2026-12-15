import { describe, expect, it } from "vitest";
import { chatRequest, modelPrompt, readReply, type ChatRequest } from "./side-chat";
import { describe as summarize, parseTable, resultDraft, tableContext } from "./side-chat-table";

const input: ChatRequest = {
  locale: "zh", revision: "1", message: "请整理这份表格", page: "inventory", fields: [], history: [], share: false,
  table: tableContext(parseTable([["Item", "quantity", "unit"], ["hidden-row-421", 2, "mL"]])),
};

describe("Side chat permission boundaries", () => {
  it("reuses per-module checks on Home including local-only analysis and spreadsheet mapping", () => {
    const home = { ...input, page: "home" };
    const answer = "ok";
    expect(readReply({ answer, action: "analysis", target: "results", measures: ["quantity"], fields: { analysis: "made up" } }, home))
      .toMatchObject({ target: "results", action: "analysis", measures: ["quantity"] });
    expect(() => readReply({ answer, action: "form", target: "results", fields: { analysis: "made up" } }, home)).toThrow();
    const proposal = { answer, action: "import", target: "inventory", mapping: { Item: "name" } };
    expect(readReply(proposal, home)).toEqual(proposal);
    expect(() => readReply({ ...proposal, mapping: { Item: "productId" } }, home)).toThrow();
    expect(() => readReply({ ...proposal, target: "entries" }, input)).toThrow();
    expect(() => readReply({ ...proposal, target: undefined }, home)).toThrow();
    expect(modelPrompt(home).user).not.toContain("hidden-row-421");
  });
  it("omits original cell text from the default model request", () => {
    expect(modelPrompt(input).user).not.toContain("hidden-row-421");
    expect(chatRequest.safeParse({ ...input, raw: "secret" }).success).toBe(false);
    expect(chatRequest.safeParse({ ...input, share: true, raw: "chosen" }).success).toBe(true);
  });
  it("refuses raw text, hidden columns or extra keys inside a summary", () => {
    const column = input.table!.summary[0];
    for (const summary of ["private row", [{ ...column, name: "private" }], [{ ...column, rows: ["private"] }]]) {
      expect(chatRequest.safeParse({ ...input, table: { ...input.table, summary } }).success).toBe(false);
    }
  });
  it("allows only declared fields, not application state or other modules", () => {
    const project = { ...input, table: undefined, page: "projects", fields: ["name", "status", "title"] };
    const form = (fields: Record<string, string>) => readReply({ answer: "ok", action: "form", fields }, project);
    expect(form({ name: "Example" }).fields).toEqual({ name: "Example" });
    expect(() => form({ status: "archived" })).toThrow();
    expect(() => form({ title: "Other module" })).toThrow();
    expect(() => readReply({ answer: "ok", action: "save" }, input)).toThrow();
    expect(readReply({ answer: "hi", action: "answer", fields: { name: "ignored" } }, project).fields).toBeUndefined();
  });
  it("rejects unknown columns, duplicate targets and attempts to choose existing IDs", () => {
    const map = (mapping: Record<string, string>) => readReply({ answer: "ok", action: "import", mapping }, input);
    expect(map({ Item: "name", quantity: "currentQuantity" }).action).toBe("import");
    expect(() => map({ Item: "inventoryId" })).toThrow();
    expect(() => map({ Item: "name", unit: "name" })).toThrow();
    expect(() => map({ extra: "name" })).toThrow();
  });
  it("drops untrusted narrative and numbers for a raw result", () => {
    const result = { ...input, page: "results", fields: ["analysis"] };
    const valid = readReply({ answer: "OK", action: "analysis", fields: { analysis: "mean 987" } }, result);
    expect(valid.fields).toBeUndefined();
    expect(() => readReply({ answer: "OK", action: "import" }, result)).toThrow();
    expect(modelPrompt(result).system).not.toContain('use action "import"');
    expect(() => readReply({ answer: "OK", action: "form", fields: { analysis: "mean 987" } }, result)).toThrow();
    expect(() => readReply({ answer: "OK", action: "analysis", groupBy: "unknown" }, result)).toThrow();
  });
});

describe("Local result summaries", () => {
  it("uses all 65 rows, excludes numeric identifiers and keeps a real zero", () => {
    const table = parseTable([["sample_id", "value", "mixed"], ...Array.from({ length: 65 }, (_, i) => [i + 101, i, i === 64 ? "<2" : i])]);
    const stats = summarize(table.headers, table.rows);
    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({ name: "value", n: 65, min: 0, max: 64, mean: 32, median: 32 });
    expect(stats[0].sd).toBeCloseTo(Math.sqrt(357.5), 9);
  });
  it("does not impute missing values or promote one row into a sample SD", () => {
    const t = parseTable([["group", "signal"], ["A", 1], ["A", 3], ["A", "NA"], ["B", 7], ["C", ""]]);
    const result = resultDraft(t, "test.csv", { groupBy: "group" }, true);
    expect(result.analysis).toContain("均值 2，样本标准差 1.41421");
    expect(result.analysis).toContain("有效 1，缺失 0，均值 7，样本标准差 无法估计");
    expect(result.analysis).toContain("全部缺失");
    expect(result.quality_limitations).toContain("未进行假设检验");
    expect(() => resultDraft(t, "test.csv", { measures: ["group"] }, true)).toThrow();
  });
  it("filters numeric patient identifiers from statistical summaries", () => {
    const table = parseTable([["样本ID", "subject", "门诊号", "value"], ["121", "166", "1121", "1.02"]]);
    expect(summarize(table.headers, table.rows).map(item => item.name)).toEqual(["value"]);
  });
  it("rejects ambiguous tables and nonnumeric input", () => {
    expect(() => parseTable([["a", "a"], ["1", "2"]])).toThrow();
    expect(() => parseTable([["a"], ["1", "2"]])).toThrow();
    expect(() => parseTable([["__proto__"], [1]])).toThrow();
    expect(() => resultDraft(parseTable([["sample"], ["A"]]), "names.csv", {}, false)).toThrow();
  });
});
