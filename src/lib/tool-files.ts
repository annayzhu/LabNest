/**
 * Tool files (Q486–Q499): a tool's saved work, kept in LabNest or downloaded, and opened again later. The content is the
 * same state a tool hands a record through the labnest-tool-v1 bridge, wrapped with the tool, a name and when it was saved,
 * so a file and a record's saved session can open each other.
 */
export const toolFileToolIds = ["free-plate-layout", "qpcr-plate-layout", "cnv-plate-layout", "qpcr-analysis", "cnv-analysis", "plasmid-workbench"] as const;
export type ToolFileToolId = (typeof toolFileToolIds)[number];
export const isToolFileToolId = (value: unknown): value is ToolFileToolId => toolFileToolIds.includes(value as ToolFileToolId);

/** The part of a downloaded file's name that says which tool opens it: `<name>.<short>.labnest.json`. */
const shortNames: Record<ToolFileToolId, string> = {
  "free-plate-layout": "free-plate",
  "qpcr-plate-layout": "qpcr-plate",
  "cnv-plate-layout": "cnv-plate",
  "qpcr-analysis": "qpcr-analysis",
  "cnv-analysis": "cnv-analysis",
  "plasmid-workbench": "plasmid",
};
export const toolFileLabels: Record<ToolFileToolId, [zh: string, en: string]> = {
  "free-plate-layout": ["自由板布局", "Free plate layout"],
  "qpcr-plate-layout": ["qPCR 板布局", "qPCR plate layout"],
  "cnv-plate-layout": ["TaqMan CNV 板布局", "TaqMan CNV plate layout"],
  "qpcr-analysis": ["qPCR 分析", "qPCR analysis"],
  "cnv-analysis": ["CNV 分析", "CNV analysis"],
  "plasmid-workbench": ["质粒工作台", "Plasmid workbench"],
};
/** Where each tool opens in LabNest, for "open it in that tool". */
export const toolFilePages: Record<ToolFileToolId, string> = {
  "free-plate-layout": "/tools/free-plate-layout",
  "qpcr-plate-layout": "/tools/qpcr-plate-layout",
  "cnv-plate-layout": "/tools/cnv-plate-layout",
  "qpcr-analysis": "/tools/qpcr-analysis",
  "cnv-analysis": "/tools/cnv-analysis",
  "plasmid-workbench": "/tools/plasmid",
};

/** Saving into LabNest is held to its upload limit; a downloaded file may be larger, up to this. */
export const TOOL_FILE_DOWNLOAD_LIMIT = 80 * 1024 * 1024;
/** At most this many tabs are open at once (Q488): analysis tools hold their data in memory. */
export const MAX_TOOL_TABS = 8;

export type ToolFileContent = { format: "labnest-tool-file"; schemaVersion: 1; toolId: ToolFileToolId; name: string; savedAt: string; hostCommit?: string; state: unknown };

export function toolFileContent(toolId: ToolFileToolId, name: string, state: unknown, savedAt = new Date().toISOString(), hostCommit?: string): ToolFileContent {
  return { format: "labnest-tool-file", schemaVersion: 1, toolId, name, savedAt, ...(hostCommit ? { hostCommit } : {}), state };
}

export function toolFileDownloadName(toolId: ToolFileToolId, name: string) {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || toolFileLabels[toolId][0];
  return `${safe}.${shortNames[toolId]}.labnest.json`;
}

export type OpenedToolFile =
  | { ok: true; toolId: ToolFileToolId; name: string; state: unknown }
  | { ok: false; reason: "other-tool"; toolId: ToolFileToolId; name: string }
  | { ok: false; reason: "studio" | "unknown" };

const baseName = (fileName: string) => fileName.replace(/\.json$/i, "").replace(/\.labnest$/i, "").replace(/\.(free-plate|qpcr-plate|cnv-plate|qpcr-analysis|cnv-analysis|plasmid)$/i, "").replace(/_workspace_backup$/i, "");

/**
 * Reads a file someone picked to open in `toolId`. Besides LabNest tool files it takes a record's saved tool session and,
 * for the free planner, its older "back up project" file; a Visualization Studio project belongs to the Studio.
 */
export function readToolFile(text: string, fileName: string, toolId: ToolFileToolId): OpenedToolFile {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return { ok: false, reason: "unknown" }; }
  if (!data || typeof data !== "object") return { ok: false, reason: "unknown" };
  const value = data as Record<string, unknown>;
  const fileTool = isToolFileToolId(value.toolId) ? value.toolId : undefined;
  const named = typeof value.name === "string" && value.name.trim() ? value.name.trim() : baseName(fileName);
  // A LabNest tool file, or the session a record keeps for a tool output ({ schemaVersion, toolId, state }).
  if (fileTool && "state" in value && (value.format === "labnest-tool-file" || value.schemaVersion === 1)) {
    return fileTool === toolId ? { ok: true, toolId, name: named, state: value.state } : { ok: false, reason: "other-tool", toolId: fileTool, name: named };
  }
  if ("figures" in value && "datasets" in value) return { ok: false, reason: "studio" };
  // The free planner's own backup is its whole workspace.
  if (Array.isArray(value.plates) && (value.version === 2 || "activePlateId" in value)) {
    if (toolId !== "free-plate-layout") return { ok: false, reason: "other-tool", toolId: "free-plate-layout", name: named };
    return { ok: true, toolId, name: typeof value.name === "string" && value.name !== "未命名项目" ? value.name : baseName(fileName), state: value };
  }
  return { ok: false, reason: "unknown" };
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json | undefined => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
/** Some tools hand their state over as a JSON string. */
const parsed = (state: unknown): Json | undefined => {
  if (typeof state === "string") { try { return object(JSON.parse(state)); } catch { return undefined; } }
  return object(state);
};
const fileNames = (sources: unknown) => list(sources).map((source) => text(object(source)?.fileName)).filter(Boolean) as string[];

/** A short description for the file list (Q497): how many plates, samples or which instrument file. */
export function toolFileSummary(toolId: ToolFileToolId, state: unknown, zh = true): string {
  const value = parsed(state);
  if (!value) return "";
  const plates = (count: number) => (count ? (zh ? `${count} 块板` : `${count} plate${count === 1 ? "" : "s"}`) : "");
  const samples = (count: number) => (count ? (zh ? `${count} 个样本` : `${count} sample${count === 1 ? "" : "s"}`) : "");
  const join = (...parts: string[]) => parts.filter(Boolean).join(" · ");
  switch (toolId) {
    case "free-plate-layout": {
      const sizes = [...new Set(list(value.plates).map((plate) => object(plate)?.plateSize).filter(Boolean))];
      return join(plates(list(value.plates).length), sizes.length ? sizes.map((size) => `${size}${zh ? " 孔" : "-well"}`).join(" / ") : "");
    }
    case "qpcr-plate-layout": {
      const setup = object(value.setup);
      return join(plates(list(object(object(value.plateEditing)?.plan)?.plates).length), samples(list(setup?.samples).length));
    }
    case "cnv-plate-layout": {
      const input = object(object(value.document)?.input) ?? object(value.input);
      return join(input?.plateType ? `${input.plateType}${zh ? " 孔" : "-well"}` : "", samples(list(input?.samples).length));
    }
    case "qpcr-analysis":
      return fileNames(value.sources).join(" · ");
    case "cnv-analysis":
      return join(text(value.fileName) ?? "", text(value.sheetName) ?? "");
    case "plasmid-workbench": {
      const tabs = list(value.tabs).length;
      return tabs ? (zh ? `${tabs} 个标签` : `${tabs} tab${tabs === 1 ? "" : "s"}`) : "";
    }
  }
}

/** The name offered on a first save (Q490): what the work is called inside the tool, else the tool and today's date. */
export function toolFileDefaultName(toolId: ToolFileToolId, state: unknown, zh = true, today = new Date()): string {
  const value = parsed(state);
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const fallback = `${toolFileLabels[toolId][zh ? 0 : 1]} ${date}`;
  if (!value) return fallback;
  const firstPlate = text(object(list(value.plates)[0])?.name);
  const named = (() => {
    switch (toolId) {
      case "free-plate-layout": return text(value.name) && value.name !== "未命名项目" && value.name !== "Untitled project" ? text(value.name) : firstPlate;
      case "qpcr-analysis": return fileNames(value.sources)[0]?.replace(/\.[^.]+$/, "");
      case "cnv-analysis": return text(value.fileName)?.replace(/\.[^.]+$/, "");
      default: return text(value.name) ?? firstPlate;
    }
  })();
  return named ? `${named} ${date}` : fallback;
}
