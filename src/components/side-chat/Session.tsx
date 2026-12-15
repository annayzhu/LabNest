"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { newClientMutationId } from "@/lib/client-mutation-id";
import type { Values } from "@/lib/copilot/side-chat";
import type { Attachment, Table } from "@/lib/copilot/side-chat-table";
import type { StructuredModuleKey } from "@/lib/structured-modules";
import type { ChatPrompt } from "./prompts";

export type Review = { file: File; mapping: Values; module: StructuredModuleKey };
export type Draft = { route: string; newEntryId?: string; statistics?: boolean; fields?: Values; review?: Review; samples?: Table; applied?: boolean };
export type Line = { role: "user" | "assistant"; text: string; source?: string; page?: string; draft?: Draft; private?: boolean; error?: boolean };
export type Tab = {
  id: string; lines: Line[]; input: string; prompt?: ChatPrompt; attachment?: Attachment; share?: boolean;
  request?: AbortController; reading?: boolean; error?: string;
};
type Target = { keys: string[]; fill: (values: Values, samples?: Table) => void };
type Registry = Set<Target>;
type Session = {
  open: boolean; setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  tabs: Tab[]; active: Tab; select: (id: string) => void; add: () => void; remove: (id: string) => void;
  update: (id: string, change: (tab: Tab) => Tab) => void;
  review?: Review & { source: Review; route: string; tabId: string; id: string };
  setReview: (review?: Session["review"]) => void;
  targets: Registry;
};
const context = createContext<Session | null>(null);
const registry = createContext<Registry | null>(null);
const blank = (id: string): Tab => ({ id, lines: [], input: "" });

/** Lives in the shared layout. No local storage, cookies, transcript tables or server-side threads. */
export function SideChatSession({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [tabs, setTabs] = useState<Tab[]>([blank("first")]);
  const [current, select] = useState("first");
  const [targets] = useState<Registry>(() => new Set());
  const [review, setReview] = useState<Session["review"]>();
  const active = tabs.find(tab => tab.id === current) ?? tabs[0];
  const update = useCallback((id: string, change: (tab: Tab) => Tab) => {
    setTabs(all => all.map(tab => tab.id === id ? change(tab) : tab));
  }, []);
  function add() {
    const tab = blank(newClientMutationId());
    setTabs(all => [...all, tab]);
    select(tab.id);
  }
  function remove(id: string) {
    const index = tabs.findIndex(tab => tab.id === id);
    tabs[index]?.request?.abort();
    if (review?.tabId === id) setReview(undefined);
    const rest = tabs.filter(tab => tab.id !== id);
    if (!rest.length) rest.push(blank(newClientMutationId()));
    setTabs(rest);
    if (active.id === id) select(rest[Math.min(index, rest.length - 1)].id);
  }
  return <context.Provider value={{ open, setOpen, tabs, active, select, add, remove, update, review, setReview, targets }}>
    <registry.Provider value={targets}>{children}</registry.Provider>
  </context.Provider>;
}
export function useSideChat() {
  const session = useContext(context);
  if (!session) throw Error("SideChatSession is required");
  return session;
}

/** Editors advertise only the fields they can safely change, never generic DOM selectors or submit callbacks. */
export function useChatTarget(keys: string[] | null, fill: Target["fill"]) {
  const targets = useContext(registry);
  useLayoutEffect(() => {
    if (!targets || keys?.length === 0) return;
    // Null registers a guard for background autosave. It never advertises a field to the model.
    const target = { keys: keys ?? [], fill };
    targets.add(target);
    return () => { targets.delete(target); };
  }, [targets, keys, fill]);
}

/** Existing titles and hand-entered metadata always win. */
export function useChatFields(fields: Record<string, [string | null | undefined, (value: string) => void]>, busy = false) {
  const empty = Object.keys(fields).filter(key => !fields[key][0]?.trim());
  useChatTarget(busy ? [] : empty, values => {
    for (const key of empty) if (values[key]) fields[key][1](values[key]);
  });
}
