"use client";

import { AiAssistantButton } from "./AiAssistant";
import { Download, FolderOpen, MoreHorizontal, Plus, Save, Upload, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { newClientMutationId } from "@/lib/client-mutation-id";
import { toolEmbed, toolFrameSource } from "@/lib/tool-embeds";
import { MAX_TOOL_TABS, readToolFile, TOOL_FILE_DOWNLOAD_LIMIT, toolFileDefaultName, toolFileLabels, toolFilePages, type ToolFileToolId } from "@/lib/tool-files";
import { handOverFile, readRecovery, takeHandedOverFile, writeRecovery, type RecoveredTab } from "@/lib/tool-tab-recovery";
import { useI18n } from "./I18nProvider";
import { Button } from "./ui/Button";
import { downloadToolFile, megabytes, SavedFiles, saveToolFile, useAsk, type Listing } from "./ToolFileDialogs";

type Tab = RecoveredTab & {
  /** Sent to the tool when it says it is ready; undefined starts it empty. */
  initialState?: unknown;
  session: string;
};

const PROTOCOL = "labnest-tool-v1";
const isDirty = (tab: RecoveredTab) => tab.touched && tab.currentText !== undefined && tab.currentText !== tab.baselineText;
const parse = (text?: string) => { try { return text === undefined ? undefined : JSON.parse(text); } catch { return undefined; } };

/**
 * A tool page with tabs (Q486–Q499): each tab is one plate layout or analysis running in its own frame, saved as a named
 * LabNest tool file or downloaded, and opened again from the list or from a file. The frames speak the record bridge
 * (labnest-tool-v1) in "file" mode, so the tools keep nothing of their own and two tabs cannot overwrite each other.
 */
export function ToolFileWorkspace({ toolId, icon }: { toolId: ToolFileToolId; icon: ReactNode }) {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const tr = (cn: string, en: string) => (zh ? cn : en);
  const label = toolFileLabels[toolId][zh ? 0 : 1];
  const embed = toolEmbed(toolId)!;
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeKey, setActiveKey] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  // Handlers read the newest tabs between renders (a close loop waits on several dialogs).
  const tabsRef = useRef(tabs);
  useLayoutEffect(() => { tabsRef.current = tabs; }, [tabs]);
  const flushes = useRef(new Map<string, (state: unknown) => void>());
  const picker = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);

  const update = useCallback((key: string, change: (tab: Tab) => Tab) => setTabs((current) => current.map((tab) => (tab.key === key ? change(tab) : tab))), [setTabs]);
  const asker = useAsk(zh);
  const { choose, tell, askName, asking } = asker;

  /** A new tab; empty ones are numbered (未命名, 未命名 2, …) so they can be told apart. */
  const newTab = useCallback((init?: Partial<Tab>): Tab => {
    const untitled = tr("未命名", "Untitled");
    const taken = new Set(tabsRef.current.map((tab) => tab.name));
    let name = untitled;
    for (let index = 2; taken.has(name); index += 1) name = `${untitled} ${index}`;
    return { key: newClientMutationId(), session: newClientMutationId(), name, touched: false, ...init };
  }, [zh]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Adds tabs unless that would pass the limit, which is then explained (Q488). */
  const addTabs = useCallback(async (added: Tab[]) => {
    if (tabsRef.current.length + added.length > MAX_TOOL_TABS) {
      await tell(tr(`最多同时打开 ${MAX_TOOL_TABS} 个标签`, `At most ${MAX_TOOL_TABS} tabs can be open`), tr("分析工具会占用较多内存。请先关掉不用的标签，再打开新的。", "Analysis tools use a lot of memory. Close a tab you no longer need, then open this one."));
      return false;
    }
    setTabs((current) => [...current, ...added]);
    setActiveKey(added.at(-1)?.key);
    return true;
  }, [tell, zh]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Opens a picked or handed-over file, or says which tool it belongs to. */
  const openText = useCallback(async (name: string, text: string) => {
    if (text.length > TOOL_FILE_DOWNLOAD_LIMIT) return void tell(tr("文件太大，无法打开", "This file is too large to open"), tr(`上限 ${megabytes(TOOL_FILE_DOWNLOAD_LIMIT)}。`, `The limit is ${megabytes(TOOL_FILE_DOWNLOAD_LIMIT)}.`));
    const file = readToolFile(text, name, toolId);
    if (file.ok) return void addTabs([newTab({ name: file.name, initialState: file.state })]);
    if (file.reason === "other-tool") {
      const other = toolFileLabels[file.toolId][zh ? 0 : 1];
      const answer = await choose(tr(`这是「${other}」的文件`, `This is a ${other} file`), tr(`「${file.name}」要在${other}中打开。`, `“${file.name}” opens in ${other}.`), [{ value: "go", label: tr(`在${other}中打开`, `Open in ${other}`), tone: "primary" }, { value: "cancel", label: tr("取消", "Cancel") }]);
      if (answer === "go") { await handOverFile(file.toolId, { name, text }); window.location.assign(toolFilePages[file.toolId]); }
      return;
    }
    await tell(file.reason === "studio" ? tr("这是 Visualization Studio 的项目文件", "This is a Visualization Studio project") : tr("无法识别这个文件", "This file is not recognized"),
      file.reason === "studio" ? tr("请在 Visualization Studio 里用“打开文件”打开。", "Open it in Visualization Studio with “Open file”.") : tr(`${label}能打开 LabNest 工具文件（.labnest.json）和记录里保存的工具方案。`, `${label} opens LabNest tool files (.labnest.json) and tool sessions saved in a record.`));
  }, [addTabs, choose, label, newTab, tell, toolId, zh]); // eslint-disable-line react-hooks/exhaustive-deps

  // Restore this device's tabs, or start with one empty tab; then open a file another tool handed over.
  useEffect(() => {
    let live = true;
    (async () => {
      const saved = await readRecovery(toolId);
      if (!live) return;
      // A tool tidies a state it reads back (fills defaults, stamps times), so a tab without unsaved changes starts over:
      // its first report is the baseline again. A tab with unsaved changes stays unsaved.
      const restored = (saved?.tabs ?? []).slice(0, MAX_TOOL_TABS).map((tab) => {
        const dirty = isDirty(tab);
        return { ...tab, touched: dirty, baselineText: dirty ? tab.baselineText : undefined, session: newClientMutationId(), initialState: parse(tab.currentText ?? tab.baselineText) };
      });
      const handed = await takeHandedOverFile(toolId);
      if (!live) return;
      const start = restored.length || handed ? restored : [newTab()];
      setTabs(start);
      setActiveKey(saved?.activeKey && start.some((tab) => tab.key === saved.activeKey) ? saved.activeKey : start[0]?.key);
      setLoaded(true);
      if (handed) await openText(handed.name, handed.text);
    })();
    return () => { live = false; };
  }, [toolId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the recovery copy current.
  useEffect(() => {
    if (!loaded) return;
    const timer = setTimeout(() => { void writeRecovery(toolId, { activeKey, tabs: tabs.map(({ key, fileId, name, revision, baselineText, currentText, touched }) => ({ key, fileId, name, revision, baselineText, currentText, touched })) }); }, 300);
    return () => clearTimeout(timer);
  }, [tabs, activeKey, loaded, toolId]);

  // The bridge: each frame is told its tab's state when ready, and reports every change.
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.data?.protocol !== PROTOCOL) return;
      const tab = tabsRef.current.find((item) => frames.current.get(item.key)?.contentWindow === event.source);
      if (!tab) return;
      const message = event.data;
      if (message.type === "TOOL_READY") {
        (event.source as Window).postMessage({ protocol: PROTOCOL, type: "CONTEXT_INIT", sessionId: tab.session, mode: "file", state: tab.initialState ?? null, samples: [], layouts: [], datasets: [], title: tab.name, language: locale }, window.location.origin);
        return;
      }
      if (message.sessionId !== tab.session) return;
      // Ask for the starting state at once: some tools report only after a change, which would then pass as the baseline.
      if (message.type === "CONTEXT_READY") { (event.source as Window).postMessage({ protocol: PROTOCOL, type: "REQUEST_DRAFT", sessionId: tab.session }, window.location.origin); return; }
      const waiting = message.type === "DRAFT_FLUSH" ? flushes.current.get(tab.key) : undefined;
      if (waiting) { waiting(message.state); return; }
      if (message.type === "DRAFT_CHANGED" || message.type === "DRAFT_FLUSH") {
        const text = JSON.stringify(message.state ?? null);
        // Until someone works in the tab, what the tool reports is how it reads the saved state: that is the baseline.
        update(tab.key, (current) => ({ ...current, currentText: text, baselineText: current.touched && current.baselineText !== undefined ? current.baselineText : text }));
        return;
      }
      if (message.type === "SAVE_ERROR") setNotice(String(message.error ?? ""));
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [locale, update]);

  /** The tab's state right now: asked from the tool, or the last report if it does not answer. */
  const currentState = useCallback(async (tab: Tab) => {
    const frame = frames.current.get(tab.key)?.contentWindow;
    const fallback = parse(tab.currentText) ?? tab.initialState;
    if (!frame) return fallback;
    return new Promise<unknown>((resolve) => {
      const timer = setTimeout(() => { flushes.current.delete(tab.key); resolve(fallback); }, 4000);
      flushes.current.set(tab.key, (state) => { clearTimeout(timer); flushes.current.delete(tab.key); resolve(state); });
      frame.postMessage({ protocol: PROTOCOL, type: "REQUEST_DRAFT", sessionId: tab.session }, window.location.origin);
    });
  }, []);

  /** Saves a tab into LabNest; `asNew` makes a new file ("save as"). Resolves false when it was not saved. */
  const save = useCallback(async (key: string, asNew = false): Promise<boolean> => {
    const tab = tabsRef.current.find((item) => item.key === key);
    if (!tab) return false;
    const state = await currentState(tab);
    const file = await saveToolFile({ toolId, zh, state, asNew, ask: { choose, tell, askName }, suggestedName: toolFileDefaultName(toolId, state, zh),
      current: tab.fileId && tab.revision ? { id: tab.fileId, revision: tab.revision, name: tab.name } : undefined });
    if (!file) return false;
    const text = JSON.stringify(state ?? null);
    // What was just asked from the tool is its newest state, so it is both what is saved and what is there now.
    update(key, (current) => ({ ...current, fileId: file.id, revision: file.revision, name: file.name, baselineText: text, currentText: text }));
    setNotice(tr(`已保存「${file.name}」`, `Saved “${file.name}”`));
    return true;
  }, [askName, choose, currentState, tell, toolId, update, zh]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Closes tabs, asking about each one with unsaved changes (Q489); several at once also offer "save all". */
  const close = useCallback(async (keys: string[]) => {
    const closing = tabsRef.current.filter((tab) => keys.includes(tab.key));
    const unsaved = closing.filter(isDirty);
    const shut: string[] = closing.filter((tab) => !isDirty(tab)).map((tab) => tab.key);
    let saveAll = false;
    for (const tab of unsaved) {
      setActiveKey(tab.key);
      const answer = saveAll ? "save" : await choose(tr(`「${tab.name}」有未保存的修改`, `“${tab.name}” has unsaved changes`), tr("关闭前要保存吗？", "Save before closing?"), [
        { value: "save", label: tr("保存", "Save"), tone: "primary" }, ...(unsaved.length > 1 ? [{ value: "all", label: tr("全部保存", "Save all") }] : []),
        { value: "discard", label: tr("不保存", "Don't save"), tone: "destructive" as const }, { value: "cancel", label: tr("取消", "Cancel") }]);
      if (answer === "cancel") break;
      if (answer === "all") saveAll = true;
      if (answer === "discard" || await save(tab.key)) shut.push(tab.key);
      else if (saveAll) break;
    }
    if (!shut.length) return;
    const order = tabsRef.current.map((tab) => tab.key);
    const left = tabsRef.current.filter((tab) => !shut.includes(tab.key));
    const next = left.length ? left : [newTab()];
    setTabs(next);
    setActiveKey((current) => {
      if (current && !shut.includes(current)) return current;
      const at = order.indexOf(current ?? "");
      return (order.slice(at + 1).find((key) => !shut.includes(key)) ?? order.slice(0, Math.max(0, at)).reverse().find((key) => !shut.includes(key))) ?? next[0].key;
    });
  }, [choose, newTab, save, zh]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = useCallback(async () => {
    const tab = tabsRef.current.find((item) => item.key === activeKey);
    if (tab) await downloadToolFile(toolId, tab.name, await currentState(tab), zh, tell);
  }, [activeKey, currentState, tell, toolId, zh]);

  const openSaved = useCallback(async (file: Listing) => {
    const open = tabsRef.current.find((tab) => tab.fileId === file.id);
    if (open) { setActiveKey(open.key); setListOpen(false); return; }
    const response = await fetch(`/api/tool-files/${file.id}`);
    const result = await response.json() as { file?: Listing & { state: unknown }; error?: string };
    if (!response.ok || !result.file) return void tell(tr("无法打开", "Could not open"), result.error);
    if (await addTabs([newTab({ fileId: file.id, name: result.file.name, revision: result.file.revision, initialState: result.file.state })])) setListOpen(false);
  }, [addTabs, newTab, tell, zh]); // eslint-disable-line react-hooks/exhaustive-deps

  // ⌘S / Ctrl+S saves the active tab, also while the cursor is inside the tool (Q490). Frames share this origin.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (activeKey && !asking) void save(activeKey);
      }
    };
    const targets: Window[] = [window];
    for (const frame of frames.current.values()) { try { if (frame.contentWindow) targets.push(frame.contentWindow); } catch { /* not this origin */ } }
    targets.forEach((target) => target.addEventListener("keydown", onKey, true));
    return () => targets.forEach((target) => target.removeEventListener("keydown", onKey, true));
  }, [activeKey, asking, save, tabs]);

  // Leaving the page with unsaved tabs gets the browser's own warning.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (tabsRef.current.some(isDirty)) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  /** Work in a frame marks the tab touched; from then on a change shows as unsaved. */
  const watchFrame = useCallback((key: string, frame: HTMLIFrameElement | null) => {
    if (!frame) { frames.current.delete(key); return; }
    if (frames.current.get(key) === frame) return;
    frames.current.set(key, frame);
    const attach = () => {
      try {
        const document = frame.contentDocument;
        if (!document || document.URL === "about:blank") return;
        const touch = () => update(key, (tab) => (tab.touched ? tab : { ...tab, touched: true }));
        for (const type of ["pointerdown", "keydown", "input", "change", "drop", "paste"]) document.addEventListener(type, touch, { capture: true });
      } catch { /* not this origin */ }
    };
    frame.addEventListener("load", attach);
  }, [update]);

  const active = tabs.find((tab) => tab.key === activeKey);
  useEffect(() => { document.querySelector(".ln-tool-files-tab[data-active]")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [activeKey, tabs.length]);
  const closeMenu = () => menu.current?.removeAttribute("open");
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(""), 3500); return () => clearTimeout(timer); }, [notice]);

  return (
    <main className="embedded-tool-workspace ln-tool-files flex h-dvh flex-col bg-surface">
      <header className="ln-tool-files-bar">
        <span className="ln-tool-files-tool">{icon}<span>{label}</span></span>
        <div className="ln-tool-files-tabs" role="tablist" aria-label={tr("打开的文件", "Open files")}>
          {tabs.map((tab) => (
            <div key={tab.key} className="ln-tool-files-tab" data-active={tab.key === activeKey || undefined} onAuxClick={(event) => { if (event.button === 1) void close([tab.key]); }}>
              <button type="button" role="tab" aria-selected={tab.key === activeKey} onClick={() => setActiveKey(tab.key)}>
                <span data-i18n-ignore>{tab.name}</span>
                {isDirty(tab) ? <span className="ln-tool-files-dot" role="img" aria-label={tr("未保存", "Unsaved")} /> : null}
              </button>
              <button type="button" className="ln-tool-files-close" aria-label={tr(`关闭「${tab.name}」`, `Close “${tab.name}”`)} onClick={() => void close([tab.key])}><X aria-hidden /></button>
            </div>
          ))}
          <button type="button" className="ln-tool-files-new" aria-label={tr("新建", "New")} onClick={() => void addTabs([newTab()])}><Plus aria-hidden /><span>{tr("新建", "New")}</span></button>
        </div>
        <div className="ln-tool-files-actions">
          <span className="ln-tool-files-notice" role="status">{notice}</span>
          <Button type="button" size="sm" onClick={() => setListOpen(true)}><FolderOpen className="h-3.5 w-3.5" aria-hidden />{tr("打开", "Open")}</Button>
          <Button type="button" size="sm" variant="primary" disabled={!active} onClick={() => activeKey && void save(activeKey)}><Save className="h-3.5 w-3.5" aria-hidden />{tr("保存", "Save")}</Button>
          <AiAssistantButton />
          <details className="ln-tool-files-menu" ref={menu}>
            <summary aria-label={tr("更多", "More")}><MoreHorizontal aria-hidden /></summary>
            <div>
              {tabs.length > 1 ? <>
                <p className="ln-tool-files-menu-heading">{tr("打开的标签", "Open tabs")}</p>
                {tabs.map((tab) => <button key={tab.key} type="button" data-active={tab.key === activeKey || undefined} onClick={() => { closeMenu(); setActiveKey(tab.key); }}><span data-i18n-ignore>{tab.name}</span>{isDirty(tab) ? <span className="ln-tool-files-dot" role="img" aria-label={tr("未保存", "Unsaved")} /> : null}</button>)}
                <hr />
              </> : null}
              <button type="button" onClick={() => { closeMenu(); if (activeKey) void save(activeKey, true); }}><Save aria-hidden />{tr("另存为…", "Save as…")}</button>
              <button type="button" onClick={() => { closeMenu(); void download(); }}><Download aria-hidden />{tr("下载文件", "Download file")}</button>
              <button type="button" onClick={() => { closeMenu(); picker.current?.click(); }}><Upload aria-hidden />{tr("打开文件…", "Open file…")}</button>
              {tabs.length > 1 ? <button type="button" onClick={() => { closeMenu(); void close(tabs.filter((tab) => tab.key !== activeKey).map((tab) => tab.key)); }}>{tr("关闭其他标签", "Close other tabs")}</button> : null}
              <button type="button" onClick={() => { closeMenu(); void close(tabs.map((tab) => tab.key)); }}>{tr("关闭全部标签", "Close all tabs")}</button>
              <Link href="/tools" onClick={closeMenu}>{tr("返回工具", "Back to tools")}</Link>
            </div>
          </details>
        </div>
        <input ref={picker} type="file" accept=".json,application/json" hidden onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) await openText(file.name, await file.text());
        }} />
      </header>
      <div className="ln-tool-files-frames">
        {tabs.map((tab) => (
          <iframe key={tab.session} ref={(frame) => watchFrame(tab.key, frame)} title={tab.name} hidden={tab.key !== activeKey} src={toolFrameSource(embed, tab.session, locale)} allow="clipboard-write" />
        ))}
      </div>
      {listOpen ? <SavedFiles toolId={toolId} zh={zh} openKeys={new Set(tabs.map((tab) => tab.fileId).filter(Boolean) as string[])} onOpen={openSaved} onClose={() => setListOpen(false)} choose={choose} onRenamed={(file) => setTabs((current) => current.map((tab) => (tab.fileId === file.id ? { ...tab, name: file.name } : tab)))} onDeleted={(id) => setTabs((current) => current.map((tab) => (tab.fileId === id ? { ...tab, fileId: undefined, revision: undefined, touched: true, baselineText: undefined } : tab)))} /> : null}
      {asker.dialog}
    </main>
  );
}
