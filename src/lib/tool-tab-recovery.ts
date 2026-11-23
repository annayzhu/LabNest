/**
 * Open tool tabs and their unsaved contents, kept on this device only (Q491), so a refresh or a crash brings every tab
 * back. IndexedDB holds analysis states of several MB that localStorage cannot. Every call fails soft: without storage
 * (private window, blocked site data) the page still works, it just cannot recover.
 */
export type RecoveredTab = {
  key: string;
  fileId?: string;
  name: string;
  revision?: number;
  /** The state as last saved (or as the tool first reported it); undefined until known. */
  baselineText?: string;
  /** The state now; undefined for a tab that has not reported yet. */
  currentText?: string;
  touched: boolean;
};
export type RecoveredWorkspace = { tabs: RecoveredTab[]; activeKey?: string };

const DB = "labnest-tool-tabs";
const STORE = "workspaces";

function open(): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
      request.onblocked = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const db = await open();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const request = action(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => { resolve(request.result); db.close(); };
      request.onerror = () => { resolve(undefined); db.close(); };
    } catch { resolve(undefined); db.close(); }
  });
}

export const readRecovery = (toolId: string) => run<RecoveredWorkspace | undefined>("readonly", (store) => store.get(toolId));
export const writeRecovery = (toolId: string, value: RecoveredWorkspace) => run("readwrite", (store) => store.put(value, toolId));

/** A file picked in one tool that belongs to another: the other tool's page opens it once it loads. */
export const handOverFile = (toolId: string, file: { name: string; text: string }) => run("readwrite", (store) => store.put(file, `pending:${toolId}`));
export async function takeHandedOverFile(toolId: string) {
  const file = await run<{ name: string; text: string } | undefined>("readonly", (store) => store.get(`pending:${toolId}`));
  if (file) await run("readwrite", (store) => store.delete(`pending:${toolId}`));
  return file;
}
