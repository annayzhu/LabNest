type DraftContext = { experimentId?: string; experimentStepId?: string; protocolVersionId?: string };
const contextKeys = ["experimentId", "experimentStepId", "protocolVersionId"] as const;

export function entryDraftKey(entryId: string | undefined, context: DraftContext, chatDraftId?: string) {
  if (entryId) return `entry-composer:${entryId}`;
  if (chatDraftId) return `entry-composer:chat:${chatDraftId}`;
  return `entry-composer:new:${JSON.stringify(contextKeys.map((key) => context[key] || ""))}`;
}

export function entryDraftMatchesContext(context: DraftContext, draft: DraftContext) {
  // Protocol selection is editable, unlike the route's Experiment/Step.
  return (["experimentId", "experimentStepId"] as const).every((key) => (context[key] || "") === (draft[key] || ""));
}
