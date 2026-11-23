import { describe, expect, it } from "vitest";
import { readToolFile, toolFileContent, toolFileDefaultName, toolFileDownloadName, toolFileSummary } from "./tool-files";

describe("tool files", () => {
  it("opens its own files and says which tool another file belongs to", () => {
    const text = JSON.stringify(toolFileContent("qpcr-plate-layout", "合成板", { version: 9 }));
    expect(readToolFile(text, "合成板.qpcr-plate.labnest.json", "qpcr-plate-layout")).toEqual({ ok: true, toolId: "qpcr-plate-layout", name: "合成板", state: { version: 9 } });
    expect(readToolFile(text, "x.json", "cnv-plate-layout")).toEqual({ ok: false, reason: "other-tool", toolId: "qpcr-plate-layout", name: "合成板" });
  });

  it("opens a record's saved tool session and the free planner's older backup", () => {
    const session = JSON.stringify({ schemaVersion: 1, toolId: "cnv-analysis", build: {}, state: { fileName: "run.xlsx" } });
    expect(readToolFile(session, "abc-r2.json", "cnv-analysis")).toMatchObject({ ok: true, name: "abc-r2", state: { fileName: "run.xlsx" } });
    const backup = JSON.stringify({ version: 2, name: "合成项目", activePlateId: "p1", plates: [{ id: "p1" }] });
    expect(readToolFile(backup, "合成项目_workspace_backup.json", "free-plate-layout")).toMatchObject({ ok: true, name: "合成项目" });
    expect(readToolFile(backup, "b.json", "qpcr-analysis")).toMatchObject({ ok: false, reason: "other-tool", toolId: "free-plate-layout" });
  });

  it("recognises a Visualization Studio project and rejects anything else", () => {
    expect(readToolFile(JSON.stringify({ figures: [], datasets: [] }), "p.studio-project.json", "qpcr-analysis")).toEqual({ ok: false, reason: "studio" });
    expect(readToolFile("not json", "x.json", "qpcr-analysis")).toEqual({ ok: false, reason: "unknown" });
  });

  it("names downloads after the work and the tool, without characters a file system refuses", () => {
    expect(toolFileDownloadName("free-plate-layout", "96孔/板:A")).toBe("96孔 板 A.free-plate.labnest.json");
    expect(toolFileDownloadName("cnv-analysis", "  ")).toBe("CNV 分析.cnv-analysis.labnest.json");
  });

  it("describes and names saved work from the state each tool hands over", () => {
    const today = new Date(2026, 10, 22);
    expect(toolFileSummary("free-plate-layout", { plates: [{ plateSize: 96 }, { plateSize: 96 }] })).toBe("2 块板 · 96 孔");
    expect(toolFileSummary("qpcr-plate-layout", JSON.stringify({ setup: { samples: [{}, {}, {}] }, plateEditing: { plan: { plates: [{}] } } }))).toBe("1 块板 · 3 个样本");
    expect(toolFileSummary("qpcr-analysis", { sources: [{ fileName: "run1.xlsx" }] })).toBe("run1.xlsx");
    expect(toolFileDefaultName("cnv-analysis", { fileName: "run7.xlsx" }, true, today)).toBe("run7 2026-11-22");
    expect(toolFileDefaultName("free-plate-layout", { name: "未命名项目", plates: [{ name: "药物板" }] }, true, today)).toBe("药物板 2026-11-22");
    expect(toolFileDefaultName("qpcr-plate-layout", undefined, false, today)).toBe("qPCR plate layout 2026-11-22");
  });
});
