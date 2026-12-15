import { expect, it } from "vitest";
import { entryDraftKey, entryDraftMatchesContext } from "./entry-draft-context";

it("isolates each new chat entry from the recoverable manual note and other chats", () => {
  const keys = [undefined, "chat-one", "chat-two"].map(id => entryDraftKey(undefined, {}, id));
  expect(new Set(keys).size).toBe(3);
  expect(entryDraftKey("existing", {}, "chat-two")).toBe("entry-composer:existing");
});

it("keeps experiment and step drafts separate and rejects unrelated legacy recovery", () => {
  const a = { experimentId: "A", experimentStepId: "one" };
  const b = { experimentId: "B", experimentStepId: "one" };
  expect(entryDraftKey(undefined, a)).not.toBe(entryDraftKey(undefined, b));
  expect(entryDraftKey(undefined, a)).not.toBe(entryDraftKey(undefined, { ...a, experimentStepId: "two" }));
  expect(entryDraftMatchesContext(a, b)).toBe(false);
  const recovered = { ...a, title: "Recovered" };
  expect(entryDraftMatchesContext(a, recovered)).toBe(true);
  expect(entryDraftKey("existing", b)).toBe("entry-composer:existing");
});

it("allows recovery of a Protocol selection made while editing a draft", () => {
  expect(entryDraftMatchesContext({ experimentId: "A", protocolVersionId: "" }, { experimentId: "A", protocolVersionId: "selected-in-editor" })).toBe(true);
});
