"use client";

import { useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useSideChat } from "./Session";
import { useI18n } from "../I18nProvider";
import { Button } from "../ui/Button";

const ImportWorkspace = dynamic(() => import("../StructuredImportWorkspace").then(mod => mod.StructuredImportWorkspace));

// A document editor also assigns its own draft ID with history.replaceState.
// Next's route may still have the original query, especially during hydration.
function subscribe(listener: () => void) {
  window.addEventListener("labnest:tool-draft", listener);
  return () => window.removeEventListener("labnest:tool-draft", listener);
}
export function currentRoute() {
  const search = new URLSearchParams(location.search).toString();
  return location.pathname + (search ? "?" + search : "");
}

export function useChatRoute() {
  const path = usePathname();
  const search = useSearchParams().toString();
  return useSyncExternalStore(subscribe, currentRoute, () => path + (search ? "?" + search : ""));
}

/** The underlying page remains mounted so cancelling a preview restores all unsaved inputs. */
export function SideChatReview() {
  const { review, setReview, update } = useSideChat();
  const route = useChatRoute();
  const { locale } = useI18n();
  if (!review || review.route !== route) return null;
  function imported() {
    if (!review) return;
    update(review.tabId, tab => ({ ...tab, lines: tab.lines.map(line => line.draft?.review === review.source ?
      { ...line, draft: { ...line.draft, applied: true } } : line) }));
    setReview();
  }
  return <section className="ln-chat-review space-y-3">
    <Button variant="ghost" size="sm" type="button" onClick={() => setReview()}>
      <ArrowLeft size={15} />{locale === "zh" ? "取消预览，返回原页面" : "Cancel preview and return"}
    </Button>
    <ImportWorkspace key={review.id} module={review.module} initialReview={review} onImported={imported} />
  </section>;
}
