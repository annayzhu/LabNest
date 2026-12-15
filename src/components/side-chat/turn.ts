import { newClientMutationId } from "@/lib/client-mutation-id";
import { importFields, importModule, newRecordFields, pageFields, type ChatRequest, type NewRecordPage, type Reply, type Values } from "@/lib/copilot/side-chat";
import { resultDraft, tableContext, type Attachment, type Table } from "@/lib/copilot/side-chat-table";
import { structuredModules } from "@/lib/structured-modules";
import { headerNames } from "@/lib/structured-template";
import type { Draft, Tab } from "./Session";

type Destination = { page: string; route: string; fields: string[]; newEntryId?: string };

function newDestination(page: NewRecordPage): Destination {
  if (!Object.hasOwn(newRecordFields, page)) throw Error("target");
  const newEntryId = page === "entries" ? newClientMutationId() : undefined;
  const suffix = newEntryId ? "?chatDraft=" + newEntryId
    : ["results", "experiments", "research-plans"].includes(page) ? "?toolDraft=" + newClientMutationId() : "";
  return { page, fields: newRecordFields[page], route: "/" + page + "/new" + suffix, newEntryId };
}

export function destination(route: string, keys: string[], editAvailable = false, newEntry = false): Destination {
  const path = route.split("?")[0];
  const page = path.split("/")[1] || "home";
  if (newEntry && (path !== "/entries/new" || route.includes("chatDraft="))) return newDestination("entries");
  // Only follow the current record's own Edit link, when the page offers it.
  if (editAvailable && !keys.length && /^\/(results|experiments|research-plans|entries|reports)\/[^/]+$/.test(path)) {
    return { page, fields: pageFields[page].filter(key => !["title", "tags", "purpose", "objective", "hypothesis", "rationale"].includes(key)), route: path + "/edit" };
  }
  // List pages may hand off to a new record, never to an arbitrary record supplied by the model.
  if (path === "/" + page && ["results", "entries", "samples", "protocols", "reports"].includes(page)) {
    return newDestination(page as NewRecordPage);
  }
  return { page, fields: keys, route };
}

export function prepareDraft(reply: Reply, target: Destination, attachment: Attachment | undefined, zh: boolean, entryDate?: string): Draft | undefined {
  if (reply.action === "answer") return;
  if (reply.target && target.page !== "home") throw Error("target");
  const { route, page, fields, newEntryId } = reply.target ? newDestination(reply.target) : target;
  const table = attachment?.sheets[attachment.selected];
  if (reply.action === "form") {
    const entry = page === "entries" && route.split("?")[0] === "/entries/new";
    const date = entry && entryDate && (newEntryId || fields.includes("occurredAt"));
    return { route, newEntryId, fields: date ? { ...reply.fields, occurredAt: entryDate } : reply.fields };
  }
  if (reply.action === "analysis" && table && attachment && fields.includes("analysis")) {
    const draft = resultDraft(table, attachment.file.name, reply, zh);
    return { route, statistics: true, fields: Object.fromEntries(Object.entries(draft).filter(([key]) => fields.includes(key))) };
  }
  if (reply.action === "import") {
    if (table && table.rows.length > 500) throw Error("limit");
    if (table && page === "samples" && fields.includes("sampleTable")) return { route, samples: table };
    const moduleKey = importModule(page);
    if (!moduleKey) throw Error("target");
    const mapping = table ? checkedMapping(moduleKey, table, reply.mapping ?? {}) : {};
    // Preserve the original Excel file for the normal first-sheet path. Other sheets and multi-line
    // CSV cells are handed to the same importer as lossless JSON records, never round-tripped via the model.
    const useOriginal = table?.sheet && attachment?.selected === 0;
    const records = () => table ? table.rows.map(row => Object.fromEntries(table.headers.map((h, index) => [h, row[index]]))) : [reply.fields];
    const file = useOriginal && attachment ? attachment.file : new File([JSON.stringify(records())],
      table && attachment ? [attachment.file.name, table.sheet, "json"].filter(Boolean).join(".") : "Copilot.json", { type: "application/json" });
    return { route, review: { file, mapping, module: moduleKey } };
  }
  throw Error("target");
}

function checkedMapping(page: keyof typeof structuredModules, table: Table, proposed: Values) {
  const allowed = importFields(page);
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, "");
  const aliases = new Map(structuredModules[page].fields.flatMap(f => headerNames(f).map(name => [normalize(name), f.key] as const)));
  const assigned = new Set<string>();
  const mapping: Values = {};
  // Preserve explicit template headers. Never silently bind stock IDs, statuses or other internal fields.
  for (const header of table.headers) {
    const exact = aliases.get(normalize(header));
    const suggested = proposed[header];
    const key = exact ?? (suggested && table.headers.some(h => aliases.get(normalize(h)) === suggested) ? "" : suggested);
    // Preserve an explicit purchase/quote distinction in the uploaded template.
    const knownKind = page === "purchases" && exact === "recordKind";
    mapping[header] = key && (knownKind || allowed.includes(key)) && !assigned.has(key) ? key : "";
    if (mapping[header]) assigned.add(key);
  }
  return mapping;
}

export async function askModel(tab: Tab, target: Destination, zh: boolean, revision: string, signal: AbortSignal) {
  const { attachment, share } = tab;
  const table = attachment?.sheets[attachment.selected];
  const body = new FormData();
  if (attachment && !table) {
    if (!share) throw Error("consent");
    body.set("file", attachment.file);
  }
  const raw = table && share ? JSON.stringify(table.rows) : undefined;
  if (raw && raw.length > 60000) throw Error("large");
  // Never forward local preview text, filenames, private replies or an old file's contents on the next turn.
  const history = tab.lines.filter(line => !line.error && !line.private).slice(-16).map(({ role, text }) => ({ role, text }));
  const input: ChatRequest = {
    locale: zh ? "zh" : "en", page: target.page, fields: target.fields, revision,
    message: tab.input.trim(), history, table: table ? tableContext(table) : undefined, share: Boolean(share), raw,
  };
  body.set("request", JSON.stringify(input));
  const response = await fetch("/api/ai/side-chat", { method: "POST", body, signal });
  const payload = await response.json();
  if (!response.ok) throw Error(payload.error);
  return payload as Reply;
}
