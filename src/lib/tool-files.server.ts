import { readFile, unlink } from "node:fs/promises";
import type { Prisma } from "@/generated/prisma/client";
import { MAX_ATTACHMENT_BYTES } from "@/lib/attachment-limits";
import { cleanupPreparedAttachmentFiles, prepareAttachmentFile, writePreparedAttachmentFiles } from "@/lib/attachment-files";
import { resolveAttachmentPath } from "@/lib/attachments";
import { prisma } from "@/lib/db";
import { cleanupErrorMessage, runPostCommitCleanup } from "@/lib/post-commit-cleanup";
import { toolFileContent, toolFileDownloadName, type ToolFileToolId } from "@/lib/tool-files";

export type ToolFileListing = { id: string; toolId: string; name: string; revision: number; summary: string; size: number; updatedAt: string };

const listing = (file: { id: string; toolId: string; name: string; revision: number; summary: string; size: number; updatedAt: Date }): ToolFileListing =>
  ({ id: file.id, toolId: file.toolId, name: file.name, revision: file.revision, summary: file.summary, size: file.size, updatedAt: file.updatedAt.toISOString() });

export class ToolFileConflict extends Error {
  constructor(readonly current: ToolFileListing) { super("conflict"); }
}
export class ToolFileTooLarge extends Error {}

export async function listToolFiles(toolId: ToolFileToolId) {
  return (await prisma.toolFile.findMany({ where: { toolId }, orderBy: { updatedAt: "desc" } })).map(listing);
}

export async function readToolFileState(id: string) {
  const file = await prisma.toolFile.findUnique({ where: { id } });
  if (!file) return undefined;
  const attachment = await prisma.attachment.findUniqueOrThrow({ where: { id: file.attachmentId } });
  const content = JSON.parse(await readFile(resolveAttachmentPath(attachment.storagePath), "utf8")) as { state: unknown };
  return { ...listing(file), state: content.state };
}

/** Removes a replaced or deleted content file once the database no longer points at it. */
async function dropContent(attachment: { id: string; storagePath: string }, fileId: string) {
  await runPostCommitCleanup([{ name: "remove tool file content", run: async () => {
    await unlink(resolveAttachmentPath(attachment.storagePath)).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
  } }], async (taskName, error) => {
    await prisma.activityLog.create({ data: { action: "attachment_cleanup_pending", targetType: "tool_file", targetId: fileId, metadataJson: { attachmentId: attachment.id, storagePath: attachment.storagePath, taskName, error: cleanupErrorMessage(error) } } });
  });
}

/**
 * Saves a new file, or a new revision of `id` when `baseRevision` is still its revision. A file someone saved since
 * (another tab or computer) is not overwritten unless `force` says so; the caller then offers "save as" or "overwrite".
 */
export async function saveToolFile(input: { toolId: ToolFileToolId; name: string; state: unknown; summary: string; id?: string; baseRevision?: number; force?: boolean }) {
  const name = input.name.trim().slice(0, 160);
  if (!name) throw new Error("请填写名称");
  const body = JSON.stringify(toolFileContent(input.toolId, name, input.state, new Date().toISOString(), process.env.LABNEST_SOURCE_REVISION));
  const size = Buffer.byteLength(body);
  if (size > MAX_ATTACHMENT_BYTES) throw new ToolFileTooLarge(String(size));
  const prepared = await prepareAttachmentFile(new File([body], toolFileDownloadName(input.toolId, name), { type: "application/json" }));
  await writePreparedAttachmentFiles([prepared]);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const attachment = await tx.attachment.create({ data: {
        filename: prepared.filename, originalFilename: prepared.originalFilename, mimeType: prepared.mimeType, size: prepared.size, storagePath: prepared.storagePath, sha256: prepared.sha256,
        metadataJson: JSON.parse(JSON.stringify(prepared.metadataJson)) as Prisma.InputJsonValue,
      } });
      if (!input.id) {
        const file = await tx.toolFile.create({ data: { toolId: input.toolId, name, attachmentId: attachment.id, summary: input.summary.slice(0, 300), size } });
        await tx.attachmentLink.create({ data: { attachmentId: attachment.id, targetType: "tool_file", targetId: file.id, linkType: "tool_file_content" } });
        return { file, replaced: undefined };
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.id}))`;
      const current = await tx.toolFile.findUnique({ where: { id: input.id } });
      if (!current || current.toolId !== input.toolId) throw new Error("这个文件已被删除，请另存为新文件");
      if (!input.force && current.revision !== input.baseRevision) throw new ToolFileConflict(listing(current));
      const file = await tx.toolFile.update({ where: { id: input.id }, data: { name, attachmentId: attachment.id, summary: input.summary.slice(0, 300), size, revision: current.revision + 1 } });
      await tx.attachmentLink.create({ data: { attachmentId: attachment.id, targetType: "tool_file", targetId: file.id, linkType: "tool_file_content" } });
      const replaced = await tx.attachment.findUnique({ where: { id: current.attachmentId } });
      if (replaced) await tx.attachment.delete({ where: { id: replaced.id } });
      return { file, replaced };
    });
    if (result.replaced) await dropContent(result.replaced, result.file.id);
    return listing(result.file);
  } catch (error) {
    await cleanupPreparedAttachmentFiles([prepared]);
    throw error;
  }
}

export async function renameToolFile(id: string, name: string) {
  const trimmed = name.trim().slice(0, 160);
  if (!trimmed) throw new Error("请填写名称");
  return listing(await prisma.toolFile.update({ where: { id }, data: { name: trimmed } }));
}

/** Deletes the file and its content for good (Q497: the list says so before asking). */
export async function deleteToolFile(id: string) {
  const removed = await prisma.$transaction(async (tx) => {
    const file = await tx.toolFile.findUnique({ where: { id } });
    if (!file) return undefined;
    const attachment = await tx.attachment.findUnique({ where: { id: file.attachmentId } });
    await tx.toolFile.delete({ where: { id } });
    if (attachment) await tx.attachment.delete({ where: { id: attachment.id } });
    await tx.activityLog.create({ data: { action: "delete_tool_file", targetType: "tool_file", targetId: id, metadataJson: { toolId: file.toolId, name: file.name } } });
    return attachment;
  });
  if (removed) await dropContent(removed, id);
  return Boolean(removed);
}
