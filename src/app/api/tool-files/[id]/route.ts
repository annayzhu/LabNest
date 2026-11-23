import { z } from "zod";
import { deleteToolFile, readToolFileState, renameToolFile } from "@/lib/tool-files.server";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const file = await readToolFileState(id);
  return file ? Response.json({ file }) : Response.json({ error: "这个文件已被删除" }, { status: 404 });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const parsed = z.object({ name: z.string().min(1).max(160) }).safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) return Response.json({ error: "请填写名称" }, { status: 400 });
  try { return Response.json({ file: await renameToolFile(id, parsed.data.name) }); }
  catch { return Response.json({ error: "这个文件已被删除" }, { status: 404 }); }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return (await deleteToolFile(id)) ? Response.json({ removed: true }) : Response.json({ error: "这个文件已被删除" }, { status: 404 });
}
