import { z } from "zod";
import { MAX_ATTACHMENT_BYTES } from "@/lib/attachment-limits";
import { isToolFileToolId, toolFileToolIds } from "@/lib/tool-files";
import { listToolFiles, saveToolFile, ToolFileConflict, ToolFileTooLarge } from "@/lib/tool-files.server";

export const runtime = "nodejs";

const saveSchema = z.object({
  toolId: z.enum(toolFileToolIds), name: z.string().min(1).max(160), state: z.unknown(), summary: z.string().max(300).default(""),
  id: z.string().optional(), baseRevision: z.number().int().positive().optional(), force: z.boolean().optional(),
});

export async function GET(request: Request) {
  const toolId = new URL(request.url).searchParams.get("toolId");
  if (!isToolFileToolId(toolId)) return Response.json({ error: "Unknown tool" }, { status: 400 });
  return Response.json({ files: await listToolFiles(toolId) });
}

/** Saves a tool file: new without `id`, otherwise a new revision of it (409 with the current file if someone saved since). */
export async function POST(request: Request) {
  const parsed = saveSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success || parsed.data.state === undefined) return Response.json({ error: "文件内容无效" }, { status: 400 });
  try {
    return Response.json({ file: await saveToolFile({ ...parsed.data, state: parsed.data.state }) });
  } catch (error) {
    if (error instanceof ToolFileConflict) return Response.json({ error: "conflict", current: error.current }, { status: 409 });
    if (error instanceof ToolFileTooLarge) return Response.json({ error: "too-large", size: Number(error.message), limit: MAX_ATTACHMENT_BYTES }, { status: 413 });
    return Response.json({ error: error instanceof Error ? error.message : "保存失败" }, { status: 400 });
  }
}
