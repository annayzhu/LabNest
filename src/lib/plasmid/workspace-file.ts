/**
 * The plasmid workbench as a tool file (Q495): every open tab comes back from the original files it was read from, the
 * saved plasmids it showed, and what a person chose on each tab. Results are not stored where they can be read again.
 */
export type PlasmidWorkspace = {
  version: 1;
  /** Original sequence and read files, base64; a tab opens again by reading them. */
  files: Array<{ path: string; base64: string }>;
  /** Saved plasmids that were open; they open again from inventory, at their newest version. */
  products: string[];
  closed: string[];
  order: string[];
  activeKey?: string;
  views: Record<string, string>;
  comparing: Record<string, string>;
  alignments: Record<string, unknown>;
  completeness: Record<string, { completeness: string; source: string | null }>;
  removed: Record<string, string[]>;
  apart: Record<string, string>;
  savedTo: Record<string, { productId: string; versionId: string }>;
  allFrames: boolean;
  /** Names of the open tabs, for the file list. */
  tabs: Array<{ key: string; name: string }>;
};

export function toBase64(bytes: Uint8Array) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

export function fromBase64(base64: string) {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at += 1) bytes[at] = text.charCodeAt(at);
  return bytes;
}

/**
 * Keeps the workspace within `limit` bytes of JSON by leaving out the largest original files first, and says which.
 * Their tabs do not come back; everything else does.
 */
export function fitWorkspace(workspace: PlasmidWorkspace, limit: number): { workspace: PlasmidWorkspace; left: string[] } {
  const size = (value: PlasmidWorkspace) => new TextEncoder().encode(JSON.stringify(value)).length;
  let files = [...workspace.files];
  const left: string[] = [];
  while (files.length && size({ ...workspace, files }) > limit) {
    const largest = files.reduce((big, file) => (file.base64.length > big.base64.length ? file : big));
    left.push(largest.path);
    files = files.filter((file) => file !== largest);
  }
  return { workspace: { ...workspace, files }, left };
}

/** What a person did on one tab; when it differs from what was last kept, closing the tab asks first. */
export function tabSignature(workspace: Pick<PlasmidWorkspace, "completeness" | "removed" | "comparing" | "alignments" | "apart">, key: string) {
  const alignment = workspace.alignments[key] as { result?: { run: string; keys: string[] }; extra?: unknown[]; regions?: Record<string, unknown> } | undefined;
  return JSON.stringify([
    workspace.completeness[key] ?? null,
    workspace.removed[key] ?? [],
    workspace.comparing[key] ?? null,
    // Opening the alignment view sets up its defaults; only reads added, regions limited or an alignment run count.
    alignment && (alignment.result || alignment.extra?.length || Object.keys(alignment.regions ?? {}).length) ? [alignment.result?.run ?? null, alignment.result?.keys ?? null, alignment.extra?.length ?? 0, Object.keys(alignment.regions ?? {}).length] : null,
    workspace.apart[key] ?? null,
  ]);
}
