"use client";

import { useEffect, useState } from "react";
import { isToolFileToolId, toolFileDefaultName, toolFileSummary, type ToolFileToolId } from "@/lib/tool-files";
import type { Listing } from "./ToolFileDialogs";
import { Button } from "./ui/Button";

/**
 * Tool files inside a record (Q498): a new output can start from a saved file, and the work at hand can be kept as a file
 * for next time. The name is asked in place, because the record's tool view is a modal dialog of its own.
 */
export function RecordToolFiles({ toolId, zh, canStart, currentState, onStart }: {
  toolId: string;
  zh: boolean;
  /** Only a new output starts from a file, so an output already in the record is never replaced by a pick here. */
  canStart: boolean;
  currentState: () => unknown;
  onStart: (state: unknown, name: string) => void;
}) {
  const tr = (cn: string, en: string) => (zh ? cn : en);
  const [files, setFiles] = useState<Listing[]>([]);
  const [naming, setNaming] = useState<string>();
  const [status, setStatus] = useState("");
  const known = isToolFileToolId(toolId) && toolId !== "plasmid-workbench";
  useEffect(() => {
    if (!known || !canStart) return;
    void fetch(`/api/tool-files?toolId=${toolId}`).then((response) => response.json()).then((result: { files?: Listing[] }) => setFiles(result.files ?? [])).catch(() => setFiles([]));
  }, [known, canStart, toolId]);
  if (!known) return null;
  const save = async () => {
    const name = naming?.trim();
    if (!name) return;
    const state = currentState();
    const response = await fetch("/api/tool-files", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ toolId, name, state, summary: toolFileSummary(toolId as ToolFileToolId, state, zh) }) });
    const result = await response.json() as { file?: Listing; error?: string; size?: number };
    if (response.ok && result.file) { setStatus(tr(`已另存为「${result.file.name}」`, `Saved as “${result.file.name}”`)); setNaming(undefined); }
    else setStatus(result.error === "too-large" ? tr("内容超过 25 MB，存不进 LabNest", "Over 25 MB; too large to keep in LabNest") : result.error ?? tr("没有保存", "Not saved"));
  };
  return <span className="record-tool-files">
    {canStart && files.length ? <select aria-label={tr("从已保存文件开始", "Start from a saved file")} value="" onChange={async (event) => {
      const file = files.find((item) => item.id === event.target.value);
      if (!file) return;
      const response = await fetch(`/api/tool-files/${file.id}`);
      const result = await response.json() as { file?: { state: unknown; name: string }; error?: string };
      if (result.file) onStart(result.file.state, result.file.name); else setStatus(result.error ?? tr("无法打开", "Could not open"));
    }}><option value="">{tr("从已保存文件开始", "Start from a saved file")}</option>{files.map((file) => <option key={file.id} value={file.id}>{file.name}{file.summary ? ` · ${file.summary}` : ""}</option>)}</select> : null}
    {naming === undefined
      ? <Button type="button" size="sm" onClick={() => { setStatus(""); setNaming(toolFileDefaultName(toolId as ToolFileToolId, currentState(), zh)); }}>{tr("另存为文件", "Save as file")}</Button>
      : <form className="record-tool-files-name" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <input autoFocus aria-label={tr("文件名称", "File name")} value={naming} maxLength={160} onChange={(event) => setNaming(event.target.value)} />
          <Button type="submit" size="sm" variant="primary" disabled={!naming.trim()}>{tr("保存", "Save")}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setNaming(undefined)}>{tr("取消", "Cancel")}</Button>
        </form>}
    {status ? <span role="status" className="text-xs text-muted">{status}</span> : null}
  </span>;
}
