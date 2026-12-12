import { validateAIRequest } from "@/lib/ai-request";
import { readAISettings } from "@/lib/ai-settings";
import { resolveAdapterForProvider } from "@/lib/ai-server";
import { chatRequest, modelPrompt, readReply } from "@/lib/copilot/side-chat";
import { jsonObject } from "@/lib/copilot/structured";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });

/** Stateless. No save tools, persisted messages, uploaded attachments or database record lookups. */
export async function POST(request: Request) {
  const boundary = validateAIRequest(request, "multipart/form-data");
  if (boundary) return fail("origin", boundary.status);
  if (Number(request.headers.get("content-length")) > 12 * 1024 * 1024) return fail("large", 413);
  const body = await request.formData().catch(() => null);
  const payload = body?.get("request");
  if (typeof payload !== "string" || payload.length > 480000) return fail("input", 400);
  let data: unknown;
  try { data = JSON.parse(payload); } catch { return fail("input", 400); }
  const parsed = chatRequest.safeParse(data);
  if (!parsed.success) return fail("input", 400);
  const input = parsed.data;
  const file = body?.get("file");
  const settings = await readAISettings();
  if (!settings.enabled || settings.revision !== input.revision) return fail("settings", 409);
  if ((file || input.raw) && (!input.share || !settings.attachmentsEnabled)) return fail("consent", 403);
  let image: { mimeType: string; base64: string } | undefined;
  if (file) {
    if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024 || input.table || input.raw) return fail("input", 400);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (/^image\/(png|jpeg|webp)$/.test(file.type)) {
        image = { mimeType: file.type, base64: Buffer.from(bytes).toString("base64") };
      } else {
        if (!/\.(txt|md|pdf|docx|json)$/i.test(file.name)) return fail("format", 400);
        const { readSourceFile } = await import("@/lib/protocol-source-text.server");
        input.raw = (await readSourceFile(file.name.replace(/\.json$/i, ".txt"), bytes)).text;
        if (!input.raw.trim()) return fail("empty", 422);
        if (input.raw.length > 60000) return fail("large", 413);
      }
    } catch { return fail("format", 422); }
  }
  const service = image ? settings.vision : settings.availability;
  if (!service.providerId || !(image ? settings.vision.ready : settings.availability.connected)) return fail(image ? "vision" : "settings", 409);
  const resolved = await resolveAdapterForProvider(service.providerId, settings.revision, { signal: request.signal, timeoutMs: 90000 });
  if (!resolved.ok) return fail("settings", resolved.status);
  const { adapter, gate } = resolved;
  const { system, user } = modelPrompt(input);
  try {
    await gate.assertAllowed();
    const reply = image ? await adapter.describeImage?.(system, user, image) : await adapter.complete?.(system, user, { json: true });
    if (!reply?.text.trim()) return fail("empty", 422);
    await gate.assertAllowed();
    try {
      const result = readReply(jsonObject(reply.text), input);
      return Response.json(result, { headers });
    } catch {
      // Plain answers are safe to display, malformed proposals must never become drafts.
      if (!/[{}]/.test(reply.text) && reply.text.length <= 24000) return Response.json({ action: "answer", answer: reply.text }, { headers });
      return fail("schema", 422);
    }
  } catch { return fail("model", 502); }
}
