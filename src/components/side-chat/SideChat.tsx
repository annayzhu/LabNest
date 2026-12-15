"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ArrowDownLeft, ArrowUp, Check, ChevronRight, FileText, Lightbulb, LoaderCircle, PanelRightClose, Paperclip, Plus, Settings, Sparkles, Square, X } from "lucide-react";
import type { AISettingsView } from "@/lib/ai-settings";
import { newClientMutationId } from "@/lib/client-mutation-id";
import { importModule, type Reply } from "@/lib/copilot/side-chat";
import { fileTypes, readAttachment } from "@/lib/copilot/side-chat-table";
import { useI18n } from "../I18nProvider";
import { useSideChat, type Draft, type Line } from "./Session";
import { currentRoute, useChatRoute } from "./Review";
import { askModel, destination, prepareDraft } from "./turn";
import { entryDate, entryRequest, localEntry } from "./entry";
import { fieldNames, pages, problems } from "./labels";
import { chatPrompts, missingPromptSlot, type ChatPrompt } from "./prompts";
import "./side-chat.css";

export function SideChat({ settings, ready, pending, children, onClose }: {
  settings?: AISettingsView; ready: boolean; pending: ReactNode; children: ReactNode; onClose: () => void;
}) {
  const zh = useI18n().locale === "zh";
  const lang = zh ? 0 : 1;
  const route = useChatRoute();
  const session = useSideChat();
  const { active, tabs, update, targets, review, setReview } = session;
  const { id, lines, input, attachment, request, reading, share } = active;
  const panel = useRef<HTMLElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [drag, setDrag] = useState(false);
  const [guide, setGuide] = useState(false);
  const table = attachment?.sheets[attachment.selected];
  const path = route.split("?")[0];
  const page = path.split("/")[1] || "home";
  const pageName = pages[page]?.[lang] ?? (zh ? "当前页面" : "Current page");
  const busy = !!request || !!reading;
  const analyze = page === "results" && path !== "/results/import";
  const localAction = !!table && (!!importModule(page) || path === "/samples" || path === "/samples/new");
  const link = settings?.availability;
  const entry = entryRequest(input);
  const verbatim = attachment ? undefined : entry?.body;
  const offerLocal = !ready && !attachment && (!input || !!entry);
  const context = !ready ? (attachment ? null : "local") : !attachment ? "message"
    : table ? (table.headers.length ? "table" : null) : settings?.attachmentsEnabled ? "file" : null;
  const prompts = context && !guide && !busy && (!input || (!lines.length && input === active.prompt?.text))
    ? chatPrompts(path, zh, context, localAction) : [];
  const missing = missingPromptSlot(active.prompt, input);
  const canSend = (ready || !!verbatim) && !!input.trim() && !busy && !missing && (!attachment || !!table || (share && settings?.attachmentsEnabled));
  const problem = (code: string) => (Object.hasOwn(problems, code) ? problems[code] : problems.model)[lang];
  const patch = (change: Partial<typeof active>) => update(id, tab => ({ ...tab, ...change }));
  const collect = () => [...new Set([...targets].flatMap(target => target.keys))];

  useEffect(() => {
    const trigger = document.activeElement;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) {
        onClose();
        if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);
  useEffect(() => {
    panel.current?.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!window.matchMedia("(max-width: 760px)").matches) composer.current?.focus({ preventScroll: true });
  }, [id]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = lines.length || request ? log.current.scrollHeight : 0;
  }, [id, lines, request, attachment]);

  function insertPrompt(prompt: ChatPrompt) {
    if (input && input !== active.prompt?.text) return;
    patch({ input: prompt.text, prompt, error: undefined });
    const field = composer.current;
    field?.focus();
    requestAnimationFrame(() => {
      if (!field || field.value !== prompt.text || document.activeElement !== field) return;
      const start = prompt.slot ? prompt.text.indexOf(prompt.slot) : prompt.text.length;
      field.setSelectionRange(start, start + (prompt.slot?.length ?? 0));
    });
  }

  async function attach(files: FileList | File[]) {
    if (!files.length || busy) return;
    if (files.length > 1 || attachment) { patch({ error: problem("single") }); return; }
    patch({ reading: true, error: undefined, share: false });
    try { patch({ attachment: await readAttachment(files[0]), reading: false }); }
    catch (error) {
      const code = error instanceof Error && Object.hasOwn(problems, error.message) ? error.message : "format";
      patch({ error: problem(code), reading: false });
    }
  }

  async function send(local = false) {
    if (busy || (!local && !canSend)) return;
    const hasEdit = Array.from(document.querySelectorAll<HTMLAnchorElement>("main a[href]"))
      .some(link => link.origin === location.origin && link.pathname === path + "/edit" && !!link.getClientRects().length);
    const target = destination(route, collect(), hasEdit, !local && !!entry);
    const date = entryDate(input);
    const controller = new AbortController();
    const message = local ? (analyze ? (zh ? "本地汇总数据" : "Summarize locally") : (zh ? "本地预览导入" : "Preview locally")) : input.trim();
    patch({ request: controller, error: undefined, share: false });
    try {
      if (table && !table.headers.length) throw Error("headers");
      if (share && !local && !settings?.attachmentsEnabled) throw Error("consent");
      let reply: Reply;
      let privateTurn = !!(local || share);
      if (local) {
        reply = { answer: zh ? "已在本地整理，未发送给模型。" : "Prepared locally without sending data to a model.",
          action: analyze ? "analysis" : "import" };
      } else if (!ready && verbatim) {
        privateTurn = true;
        reply = localEntry(verbatim, zh);
      } else {
        if (!settings || !ready) throw Error("settings");
        try {
          reply = await askModel(active, target, zh, settings.revision, controller.signal);
        } catch (error) {
          if (!verbatim || !(error instanceof Error) || error.message !== "schema") throw error;
          privateTurn = true;
          reply = localEntry(verbatim, zh);
          reply.answer = (zh ? "模型的格式有误，" : "The model reply was invalid. ") + reply.answer;
        }
      }
      if (controller.signal.aborted) return;
      const draft = prepareDraft(reply, target, attachment, zh, date);
      const shared = !local && share ? (zh ? "已发送原文" : "Original shared") : undefined;
      const user: Line = { role: "user", page, text: message, source: [attachment?.file.name, table?.sheet, shared].filter(Boolean).join(" · "), private: privateTurn };
      const assistant: Line = { role: "assistant", text: reply.answer, draft, private: privateTurn };
      update(id, tab => tab.request === controller ? {
        ...tab, input: local ? tab.input : "", prompt: local ? tab.prompt : undefined,
        share: false, request: undefined, lines: [...tab.lines, user, assistant],
      } : tab);
    } catch (error) {
      if (!controller.signal.aborted) patch({ request: undefined, error: problem(error instanceof Error ? error.message : "model") });
    }
  }

  function apply(draft: Draft) {
    if (draft.applied) return;
    if (draft.route !== route || route !== currentRoute()) { patch({ error: problem("target") }); return; }
    if (review && review.route === route) { patch({ error: problem("review") }); return; }
    if (document.querySelector('main form[aria-busy="true"]')) { patch({ error: problem("target") }); return; }
    if (draft.review) {
      setReview({ ...draft.review, source: draft.review, route, tabId: id, id: newClientMutationId() });
    } else {
      const fields = draft.fields ?? {};
      const keys = collect();
      const wanted = draft.samples ? ["sampleTable"] : Object.keys(fields);
      if (!wanted.some(key => keys.includes(key)) || wanted.some(key => !keys.includes(key) && key !== "title" && key !== "analysisMethod")) {
        patch({ error: problem("target") }); return;
      }
      const recipients = [...targets].filter(target => target.keys.some(key => wanted.includes(key)));
      for (const target of targets) if (!target.keys.length) target.fill({});
      for (const target of recipients) target.fill(fields, draft.samples);
    }
    if (draft.review) patch({ error: undefined });
    else update(id, tab => ({ ...tab, error: undefined, lines: tab.lines.map(line => line.draft === draft ? { ...line, draft: { ...draft, applied: true } } : line) }));
    if (matchMedia("(max-width: 1099px)").matches) onClose();
    window.scrollTo({ top: 0 });
  }

  function renderDraft(draft: Draft) {
    if (review && draft.review === review.source && review.route === route) return <span className="ln-chat-status">{zh ? "请在页面上逐行核对" : "Review each row on the page."}</span>;
    const appliedLabel = draft.review ? (zh ? "已确认导入" : "Import confirmed")
      : draft.route !== route ? (zh ? "已填入原页面" : "Inserted on the original page")
      : draft.samples ? (zh ? "请核对列名，加入表格后再保存" : "Review columns and add rows before saving.")
      : (zh ? "已填入页面，请在页面上保存" : "Inserted. Use the page to save.");
    return <div className="ln-chat-draft">
      {draft.statistics && draft.fields?.summary ? <p>{draft.fields.summary}</p> : null}
      {draft.fields ? <details><summary>{zh ? "查看草稿" : "Review draft"} · {Object.keys(draft.fields).length}</summary>
        {Object.entries(draft.fields).map(([key, value]) => <p key={key}><strong>{fieldNames[key]?.[lang] ?? key}</strong><br />{value}</p>)}</details> : null}
      {draft.applied ? <span className="ln-chat-status"><Check size={15} />{appliedLabel}</span>
        : draft.route === route ? <button type="button" className="ln-chat-apply" onClick={() => apply(draft)}>
        {draft.review || draft.samples ? (zh ? "在页面逐行核对" : "Review rows on page") : (zh ? "填入当前页面" : "Fill this page")}<ChevronRight size={15} />
      </button> : <Link href={draft.route} className="ln-chat-apply" prefetch={false}>
        {draft.newEntryId ? (zh ? "打开并预填快速记录" : "Open and fill new entry")
          : (zh ? "打开草稿对应的页面" : "Open target page")}<ChevronRight size={15} /></Link>}
    </div>;
  }

  function acceptDrag(event: DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault(); event.stopPropagation(); setDrag(true);
  }
  const promptLabel = zh ? "提示词" : "Prompt suggestions";
  const choices = prompts.length ? <div className="ln-chat-prompts" role="group" aria-label={promptLabel}>
    {prompts.map(prompt => <button type="button" key={prompt.label} onClick={() => insertPrompt(prompt)}>
      <span><strong>{prompt.label}</strong>{prompt.text}</span><ArrowDownLeft size={16} aria-hidden />
    </button>)}
  </div> : null;
  return <aside id="ai-assistant-panel" aria-label={zh ? "AI 助手" : "AI assistant"} className="ln-side-chat" ref={panel}
    onDragEnter={acceptDrag} onDragOver={acceptDrag} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false); }}
    onDrop={e => { e.preventDefault(); e.stopPropagation(); setDrag(false); void attach(e.dataTransfer.files); }}>
    <div className="ln-chat-head" data-i18n-ignore>
      <div className="ln-chat-tabs" role="tablist" aria-label={zh ? "对话" : "Chats"}>
        {tabs.map((tab, index) => {
          const first = tab.lines[0]?.text;
          const origin = pages[tab.lines[0]?.page ?? ""]?.[lang];
          const title = first && first.length <= 10 ? first : (origin ?? (zh ? "对话" : "Chat")) + " " + (index + 1);
          return <div key={tab.id} className="ln-chat-tab" data-active={tab.id === id}>
            <button type="button" role="tab" aria-selected={id === tab.id} aria-controls={id === tab.id ? "ln-chat-thread" : undefined}
              onClick={() => session.select(tab.id)} onKeyDown={e => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  e.preventDefault(); session.select(tabs[(index + (e.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length].id);
                }
              }}>{tab.request ? <LoaderCircle className="animate-spin" size={13} /> : null}{title}</button>
            <button type="button" aria-label={(zh ? "关闭" : "Close ") + title} onClick={() => session.remove(tab.id)}><X size={14} /></button>
          </div>;
        })}
      </div>
      <button type="button" aria-label={zh ? "新对话" : "New chat"} onClick={session.add}><Plus size={17} /></button>
      <Link href="/ai" onClick={onClose} aria-label={zh ? "AI 设置" : "AI settings"}><Settings size={16} /></Link>
      <button type="button" aria-label={zh ? "收起侧聊" : "Collapse chat"} onClick={onClose}><PanelRightClose size={17} /></button>
    </div>
    <div id="ln-chat-thread" ref={log} className="ln-chat-thread" role="tabpanel">
      <div className="ln-chat-meta" data-i18n-ignore>
        <span><Sparkles size={15} />{pageName}</span>
        <button type="button" aria-expanded={guide} onClick={() => setGuide(value => !value)}>{zh ? "助手功能" : "Features"}<ChevronRight size={14} /></button>
      </div>
      {pending}
      {guide ? <div className="ln-chat-guide">{children}</div> : null}
      <div className="ln-chat-messages" data-i18n-ignore role="log" aria-live="polite">
        {!lines.length && !busy && !guide ? <div className="ln-chat-empty">
          <strong><span className="ln-chat-mark"><Sparkles size={20} /></span>
            {ready ? (zh ? "想在这里做什么？" : "What would you like to do?") : offerLocal ? (zh ? "可以用原文起草快速记录" : "Draft an entry from your text") : (zh ? "连接模型后即可对话" : "Connect a model to chat")}</strong>
          {choices}
          {!ready && !offerLocal ? <Link className="ln-chat-apply" href="/ai" onClick={onClose}>{zh ? "打开 AI 设置" : "Open AI settings"}<ChevronRight size={14} /></Link> : null}
        </div> : null}
        {lines.map((line, index) => <div key={index} className={'ln-chat-line is-' + line.role}>
          {line.source ? <div className="ln-chat-source"><FileText size={14} />{line.source}</div> : null}
          <p>{line.text}</p>
          {line.draft ? renderDraft(line.draft) : null}
        </div>)}
        {busy ? <div className="ln-chat-status" role="status"><LoaderCircle size={15} className="animate-spin" />{reading ? (zh ? "正在读取文件…" : "Reading file…") : (zh ? "正在处理…" : "Working…")}</div> : null}
      </div>
      {lines.length && choices ? <details key={id} className="ln-chat-more" data-i18n-ignore
        onToggle={e => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: "nearest" }); }}>
        <summary><Lightbulb size={15} />{promptLabel}<ChevronRight size={14} /></summary>
        {choices}
      </details> : null}
    </div>
    <div className="ln-chat-bottom" data-i18n-ignore>
      {active.error ? <p role="alert">{active.error}</p> : null}
      {missing ? <p className="ln-chat-slot" role="status">{zh ? "请替换" + missing + "后再发送" : "Replace " + missing + " before sending"}</p> : null}
      <div className="ln-chat-composer">
        {attachment ? <div className="ln-chat-attachment">
          <div className="ln-chat-file"><FileText size={16} /><span>{attachment.file.name}</span>
            <button type="button" disabled={busy} aria-label={zh ? "移除文件" : "Remove file"} onClick={() => patch({ attachment: undefined, share: false, error: undefined })}><X size={15} /></button></div>
          {attachment.sheets.length > 1 ? <select disabled={busy} value={attachment.selected} aria-label={zh ? "工作表" : "Worksheet"}
            onChange={e => patch({ attachment: { ...attachment, selected: Number(e.target.value) }, share: false, error: undefined })}>
            {attachment.sheets.map((sheet, index) => <option key={index} value={index}>{sheet.sheet}</option>)}</select> : null}
          {table ? <div className="ln-chat-count">{table.headers.length ? (zh ? table.rows.length + " 行 · " + table.headers.length + " 列" : table.rows.length + " rows · " + table.headers.length + " columns") : problem("headers")}
            {localAction && table.headers.length ? <button type="button" onClick={() => void send(true)} disabled={busy}>{analyze ? (zh ? "本地汇总" : "Summarize locally") : (zh ? "本地预览" : "Preview locally")}</button> : null}</div> : null}
          {ready && table && !share ? <p>{zh ? "仅发送列名、行数和统计摘要" : "Only headers, row count and summaries are shared"}</p> : null}
          {settings?.attachmentsEnabled ? <label><input type="checkbox" checked={!!share} disabled={busy} onChange={e => patch({ share: e.target.checked, error: undefined })} />
            {table ? (zh ? "本次也发送原始行" : "Include original rows this time") : (zh ? "本次发送文件正文或图片" : "Share text or image this time")}</label> :
            ready ? <Link href="/ai" onClick={onClose}>{zh ? "在 AI 设置中允许发送附件内容" : "Allow file contents in AI settings"}</Link> : null}
        </div> : null}
        <textarea rows={2} maxLength={8000} ref={composer} aria-label={zh ? "输入消息" : "Message"} value={input} disabled={!!request} placeholder={zh ? "输入消息，或将文件拖到这里" : "Ask a question or drop a file here"}
          onChange={e => patch({ input: e.target.value, prompt: e.target.value ? active.prompt : undefined, error: undefined })}
          onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); void attach(e.clipboardData.files); } }}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); void send(); } }} />
        <div className="ln-chat-tools">
          <input ref={picker} type="file" accept={fileTypes} hidden onChange={e => { if (e.target.files) void attach(e.target.files); e.target.value = ""; }} />
          <button type="button" aria-label={zh ? "添加文件" : "Attach file"} disabled={busy || !!attachment} onClick={() => picker.current?.click()}><Paperclip size={17} /></button>
          <span>{ready ? ((attachment?.file.type.startsWith("image/") ? settings?.vision.model : link?.model) || link?.providerName)
            : verbatim ? (zh ? "仅在本地起草" : "Local draft only") : (zh ? "未连接" : "Disconnected")}</span>
          {request ? <button type="button" className="ln-chat-send" aria-label={zh ? "停止" : "Stop"} onClick={() => { request.abort(); patch({ request: undefined }); }}><Square size={14} /></button>
            : <button type="button" className="ln-chat-send" aria-label={zh ? "发送" : "Send"} disabled={!canSend} onClick={() => void send()}><ArrowUp size={18} /></button>}
        </div>
      </div>
    </div>
    {drag ? <div className="ln-chat-drop">{zh ? "松开以添加文件" : "Drop file to attach"}</div> : null}
  </aside>;
}
