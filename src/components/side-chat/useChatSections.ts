import type { Editor } from "@tiptap/core";
import { prefixedClientId } from "@/lib/client-mutation-id";
import { useChatTarget } from "./Session";

/** Apply one undoable transaction to the live editor. An existing paragraph is never overwritten. */
export function useChatSections(editor: Editor | null, kind: "protocol" | "scientific", allowed: string[]) {
  const section = kind + "Section";
  const keys: string[] = [];
  if (editor?.isEditable && !editor.isDestroyed) {
    editor.state.doc.forEach(node => {
      if (node.type.name === section && allowed.includes(node.attrs.sectionKey)) keys.push(node.attrs.sectionKey);
    });
  }
  useChatTarget(keys, values => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return;
    const tr = editor.state.tr;
    editor.state.doc.forEach((node, pos) => {
      const key = node.attrs.sectionKey;
      if (node.type.name !== section || !keys.includes(key) || !values[key]) return;
      const attrs = kind === "protocol"
        ? { protocolBlockId: prefixedClientId("chat"), protocolBlockType: "rich_text" }
        : { scientificBlockId: prefixedClientId("chat"), scientificBlockType: "text" };
      const paragraphs = values[key].split(/\r?\n/).map(line =>
        editor.schema.nodes.paragraph.create(attrs, line ? editor.schema.text(line) : undefined));
      const empty = node.childCount === 1 && node.firstChild?.type.name === "paragraph" && !node.firstChild.content.size;
      const end = tr.mapping.map(pos + node.nodeSize - 1);
      tr.replaceWith(empty ? tr.mapping.map(pos + 1) : end, end, paragraphs);
    });
    if (tr.docChanged) editor.view.dispatch(tr);
  });
}
