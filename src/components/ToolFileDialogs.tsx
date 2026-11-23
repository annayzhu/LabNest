"use client";

import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { TOOL_FILE_DOWNLOAD_LIMIT, toolFileContent, toolFileDownloadName, toolFileSummary, type ToolFileToolId } from "@/lib/tool-files";
import { Button } from "./ui/Button";
import { DialogHeader } from "./ui/DialogShell";
import { formInputClass } from "./forms";
import "./tool-files.css";

/** The dialogs and requests every tool-file page shares: the tool page with tabs and the plasmid workbench. */
export type Listing = { id: string; name: string; revision: number; summary: string; size: number; updatedAt: string };
export type Choice<T extends string> = { value: T; label: string; tone?: "primary" | "destructive" };
type Ask = { title: string; body?: ReactNode; choices: Choice<string>[]; resolve: (value: string) => void };
export type Choose = <T extends string>(title: string, body: ReactNode, choices: Choice<T>[]) => Promise<T>;
export const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/**
 * Questions with any number of answers (Save / Don't save / Cancel), asked one at a time. Render `dialog` once; `choose`
 * resolves with the picked value, `tell` only informs, and `askName` asks for a file name.
 */
export function useAsk(zh: boolean) {
  const tr = (cn: string, en: string) => (zh ? cn : en);
  const [ask, setAsk] = useState<Ask>();
  const choose: Choose = useCallback((title, body, choices) => new Promise((resolve) => setAsk({ title, body, choices, resolve: resolve as (value: string) => void })), []);
  const tell = useCallback((title: string, body?: ReactNode) => choose(title, body, [{ value: "ok", label: zh ? "知道了" : "OK", tone: "primary" }]), [choose, zh]);
  const askName = useCallback(async (title: string, suggested: string) => {
    let value = suggested;
    const answer = await choose(title, <label className="block"><span className="mb-1 block text-xs font-semibold text-graphite">{tr("名称", "Name")}</span><input autoFocus className={formInputClass} defaultValue={suggested} maxLength={160} onChange={(event) => { value = event.target.value; }} /></label>,
      [{ value: "save", label: tr("保存", "Save"), tone: "primary" }, { value: "cancel", label: tr("取消", "Cancel") }]);
    return answer === "save" && value.trim() ? value.trim() : undefined;
  }, [choose, zh]); // eslint-disable-line react-hooks/exhaustive-deps
  const dialog = ask ? <AskDialog ask={ask} onDone={() => setAsk(undefined)} /> : null;
  return { choose, tell, askName, dialog, asking: Boolean(ask) };
}

/**
 * Saves `state` into LabNest: a new file when `current` is undefined or `asNew`, otherwise a new revision of it. Asks the
 * name when needed, offers "save as" or "overwrite" when someone saved the file since, and explains a file too large.
 */
export async function saveToolFile({ toolId, zh, state, current, asNew = false, suggestedName, ask }: {
  toolId: ToolFileToolId; zh: boolean; state: unknown; current?: { id: string; revision: number; name: string }; asNew?: boolean; suggestedName: string;
  ask: Pick<ReturnType<typeof useAsk>, "choose" | "tell" | "askName">;
}): Promise<Listing | undefined> {
  const tr = (cn: string, en: string) => (zh ? cn : en);
  let name = current?.name ?? suggestedName;
  if (!current || asNew) {
    const picked = await ask.askName(asNew ? tr("另存为", "Save as") : tr("保存到 LabNest", "Save to LabNest"), current ? `${current.name} ${tr("副本", "copy")}` : suggestedName);
    if (!picked) return undefined;
    name = picked;
  }
  const post = (force?: boolean, fresh?: boolean) => fetch("/api/tool-files", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ toolId, name, state, summary: toolFileSummary(toolId, state, zh), ...(current && !asNew && !fresh ? { id: current.id, baseRevision: current.revision, force } : {}) }) });
  let response = await post();
  if (response.status === 409) {
    const { current: there } = await response.json() as { current: Listing };
    const answer = await ask.choose(tr("这个文件在别处已经保存过", "This file was saved elsewhere"), tr(`「${there.name}」在 ${new Date(there.updatedAt).toLocaleString()} 被另一个标签或另一台电脑保存过。覆盖会替换那次保存的内容。`, `“${there.name}” was saved from another tab or computer at ${new Date(there.updatedAt).toLocaleString()}. Overwriting replaces what was saved then.`),
      [{ value: "new", label: tr("另存为新文件", "Save as a new file"), tone: "primary" }, { value: "overwrite", label: tr("覆盖", "Overwrite"), tone: "destructive" }, { value: "cancel", label: tr("取消", "Cancel") }]);
    if (answer === "cancel") return undefined;
    if (answer === "new") { const picked = await ask.askName(tr("另存为", "Save as"), `${name} ${tr("副本", "copy")}`); if (!picked) return undefined; name = picked; response = await post(false, true); }
    else response = await post(true);
  }
  if (response.status === 413) {
    const { size, limit } = await response.json() as { size: number; limit: number };
    await ask.tell(tr("内容太大，存不进 LabNest", "Too large to keep in LabNest"), tr(`这次内容 ${megabytes(size)}，LabNest 每个文件最多 ${megabytes(limit)}。可以在 ⋯ 里“下载文件”保存到电脑。`, `This is ${megabytes(size)}; LabNest keeps files up to ${megabytes(limit)}. Use “Download file” in ⋯ to keep it on this computer.`));
    return undefined;
  }
  const result = await response.json() as { file?: Listing; error?: string };
  if (!response.ok || !result.file) { await ask.tell(tr("没有保存", "Not saved"), result.error); return undefined; }
  return result.file;
}

/** Downloads `state` as a LabNest tool file; false when it is over the download limit (already explained). */
export async function downloadToolFile(toolId: ToolFileToolId, name: string, state: unknown, zh: boolean, tell: (title: string, body?: ReactNode) => Promise<unknown>) {
  const body = JSON.stringify(toolFileContent(toolId, name, state));
  if (body.length > TOOL_FILE_DOWNLOAD_LIMIT) {
    await tell(zh ? "文件太大" : "File too large", zh ? `下载文件最多 ${megabytes(TOOL_FILE_DOWNLOAD_LIMIT)}。` : `Downloaded files are limited to ${megabytes(TOOL_FILE_DOWNLOAD_LIMIT)}.`);
    return false;
  }
  const url = URL.createObjectURL(new Blob([body], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = toolFileDownloadName(toolId, name);
  link.click();
  // Safari and iPad drop a download whose address is released at once.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

function AskDialog({ ask, onDone }: { ask: Ask; onDone: () => void }) {
  const titleId = useId();
  const answer = (value: string) => { ask.resolve(value); onDone(); };
  const cancel = ask.choices.find((choice) => choice.value === "cancel")?.value ?? ask.choices.at(-1)!.value;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") answer(cancel); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="ln-modal-layer fixed inset-0 z-[90] grid place-items-center p-4" role="presentation">
      <div className="ln-modal-backdrop pointer-events-none absolute inset-0 bg-ink/35 backdrop-blur-[2px]" aria-hidden />
      <section role="dialog" aria-modal="true" aria-labelledby={titleId} className="ln-dialog relative z-10 w-full max-w-md">
        <DialogHeader title={ask.title} titleId={titleId} />
        <form className="p-4" onSubmit={(event) => { event.preventDefault(); answer(ask.choices.find((choice) => choice.tone === "primary")?.value ?? ask.choices[0].value); }}>
          {ask.body ? <div className="text-sm leading-6 text-graphite">{ask.body}</div> : null}
          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-hairline pt-3">
            {ask.choices.map((choice) => <Button key={choice.value} type={choice.tone === "primary" ? "submit" : "button"} size="sm" variant={choice.tone === "primary" ? "primary" : choice.tone === "destructive" ? "destructive" : "secondary"} onClick={choice.tone === "primary" ? undefined : () => answer(choice.value)}>{choice.label}</Button>)}
          </div>
        </form>
      </section>
    </div>
  );
}


/** The saved files of this tool (Q497): open, rename, delete. */
export function SavedFiles({ toolId, zh, openKeys, onOpen, onClose, choose, onRenamed, onDeleted }: {
  toolId: ToolFileToolId; zh: boolean; openKeys: Set<string>;
  onOpen: (file: Listing) => void; onClose: () => void;
  choose: Choose;
  onRenamed: (file: Listing) => void; onDeleted: (id: string) => void;
}) {
  const tr = (cn: string, en: string) => (zh ? cn : en);
  const titleId = useId();
  const [files, setFiles] = useState<Listing[]>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const failed = zh ? "列表读取失败" : "Could not load the list";
  const fetchList = useCallback(() => fetch(`/api/tool-files?toolId=${toolId}`).then(async (response) => ({ ok: response.ok, ...(await response.json() as { files?: Listing[]; error?: string }) })), [toolId]);
  const show = useCallback((result: Awaited<ReturnType<typeof fetchList>>) => { if (result.ok && result.files) setFiles(result.files); else setError(result.error ?? failed); }, [failed]);
  const load = useCallback(async () => show(await fetchList()), [fetchList, show]);
  useEffect(() => {
    let live = true;
    fetchList().then((result) => { if (live) show(result); }).catch(() => { if (live) setError(failed); });
    return () => { live = false; };
  }, [fetchList, show, failed]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const shown = (files ?? []).filter((file) => `${file.name} ${file.summary}`.toLowerCase().includes(query.trim().toLowerCase()));
  const rename = async (file: Listing) => {
    let value = file.name;
    const answer = await choose(tr("重命名", "Rename"), <input autoFocus className={formInputClass} defaultValue={file.name} maxLength={160} aria-label={tr("名称", "Name")} onChange={(event) => { value = event.target.value; }} />, [{ value: "ok", label: tr("重命名", "Rename"), tone: "primary" }, { value: "cancel", label: tr("取消", "Cancel") }]);
    if (answer !== "ok" || !value.trim() || value.trim() === file.name) return;
    const response = await fetch(`/api/tool-files/${file.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: value.trim() }) });
    const result = await response.json() as { file?: Listing; error?: string };
    if (result.file) { onRenamed(result.file); await load(); } else setError(result.error ?? "");
  };
  const remove = async (file: Listing) => {
    const answer = await choose(tr(`删除「${file.name}」？`, `Delete “${file.name}”?`), tr("删除后不能恢复。已经打开的标签会保留内容，但不再对应这个文件。", "This cannot be undone. A tab that has it open keeps its contents but is no longer tied to this file."), [{ value: "delete", label: tr("删除", "Delete"), tone: "destructive" }, { value: "cancel", label: tr("取消", "Cancel") }]);
    if (answer !== "delete") return;
    const response = await fetch(`/api/tool-files/${file.id}`, { method: "DELETE" });
    if (response.ok || response.status === 404) { onDeleted(file.id); await load(); }
  };
  return (
    <div className="ln-modal-layer fixed inset-0 z-[80] grid place-items-center p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="ln-modal-backdrop pointer-events-none absolute inset-0 bg-ink/35 backdrop-blur-[2px]" aria-hidden />
      <section role="dialog" aria-modal="true" aria-labelledby={titleId} className="ln-dialog ln-tool-files-list relative z-10 w-full max-w-2xl" data-form="sheet">
        <DialogHeader title={tr("打开已保存的文件", "Open a saved file")} titleId={titleId} onClose={onClose} closeLabel={tr("关闭", "Close")} />
        <div className="ln-dialog-body">
          <input type="search" className={formInputClass} placeholder={tr("搜索名称或内容", "Search names or contents")} aria-label={tr("搜索", "Search")} value={query} onChange={(event) => setQuery(event.target.value)} />
          {error ? <p className="mt-2 text-sm text-error" role="alert">{error}</p> : null}
          {files === undefined ? <p className="mt-3 text-sm text-muted">{tr("正在读取…", "Loading…")}</p> : !files.length ? <p className="mt-3 text-sm text-muted">{tr("还没有保存过文件。在标签里点“保存”后，文件会出现在这里。", "No saved files yet. Files appear here after you press Save in a tab.")}</p> : (
            <ul className="ln-tool-files-rows">
              {shown.map((file) => (
                <li key={file.id}>
                  <button type="button" className="ln-tool-files-row-open" onClick={() => onOpen(file)}>
                    <strong data-i18n-ignore>{file.name}</strong>
                    <span>{[file.summary, new Date(file.updatedAt).toLocaleString(zh ? "zh-CN" : "en-US", { dateStyle: "medium", timeStyle: "short" }), megabytes(file.size), openKeys.has(file.id) ? tr("已打开", "Open") : ""].filter(Boolean).join(" · ")}</span>
                  </button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => void rename(file)}>{tr("重命名", "Rename")}</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => void remove(file)}>{tr("删除", "Delete")}</Button>
                </li>
              ))}
              {!shown.length ? <li className="text-sm text-muted">{tr("没有符合的文件", "No matching files")}</li> : null}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
