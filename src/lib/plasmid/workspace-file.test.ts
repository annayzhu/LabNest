import { describe, expect, it } from "vitest";
import { fitWorkspace, fromBase64, tabSignature, toBase64, type PlasmidWorkspace } from "./workspace-file";

const workspace = (files: PlasmidWorkspace["files"]): PlasmidWorkspace => ({ version: 1, files, products: [], closed: [], order: [], views: {}, comparing: {}, alignments: {}, completeness: {}, removed: {}, apart: {}, savedTo: {}, allFrames: false, tabs: [] });

describe("plasmid workspace file", () => {
  it("round-trips the original bytes", () => {
    const bytes = new Uint8Array(70_000).map((_, at) => at % 251);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });

  it("leaves out the largest originals first until it fits, and names them", () => {
    const fitted = fitWorkspace(workspace([{ path: "small.gb", base64: "A".repeat(100) }, { path: "big.ab1", base64: "B".repeat(5000) }, { path: "mid.ab1", base64: "C".repeat(1000) }]), 1800);
    expect(fitted.left).toEqual(["big.ab1"]);
    expect(fitted.workspace.files.map((file) => file.path)).toEqual(["small.gb", "mid.ab1"]);
    expect(fitWorkspace(workspace([{ path: "a", base64: "A" }]), 10_000).left).toEqual([]);
  });

  it("counts what a person chose, not the alignment view setting itself up", () => {
    const base = workspace([]);
    const opened = tabSignature(base, "k");
    expect(tabSignature({ ...base, alignments: { k: { left: [], extra: [], regions: {}, minQuality: 20 } } }, "k")).toBe(opened);
    expect(tabSignature({ ...base, alignments: { k: { left: ["r"], extra: [], regions: {}, minQuality: 30 } } }, "k")).toBe(opened);
    expect(tabSignature({ ...base, alignments: { k: { extra: [], regions: {}, result: { run: "1", keys: ["r"] } } } }, "k")).not.toBe(opened);
    expect(tabSignature({ ...base, completeness: { k: { completeness: "complete", source: "person" } } }, "k")).not.toBe(opened);
  });
});
