import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const service = vi.hoisted(() => ({
  read: vi.fn(), resolve: vi.fn(), gate: vi.fn(), complete: vi.fn(), describeImage: vi.fn(),
}));
vi.mock("@/lib/ai-settings", () => ({ readAISettings: service.read }));
vi.mock("@/lib/ai-server", () => ({ resolveAdapterForProvider: service.resolve }));

const settings = {
  enabled: true, revision: "current", attachmentsEnabled: true,
  availability: { providerId: "text", connected: true }, vision: { providerId: "image", ready: true },
};

function request(changes: Record<string, unknown>, file?: File, origin = "http://localhost:3002") {
  const body = new FormData();
  body.append("request", JSON.stringify({
    locale: "zh", revision: "current", page: "projects", fields: ["name"],
    history: [], message: "整理材料", share: false, ...changes,
  }));
  if (file) body.append("file", file);
  return new Request("http://localhost:3002/api/ai/side-chat", { method: "POST", headers: { origin }, body });
}

describe("Side chat API", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    service.read.mockResolvedValue(settings);
    service.resolve.mockResolvedValue({
      ok: true, gate: { assertAllowed: service.gate },
      adapter: { complete: service.complete, describeImage: service.describeImage },
    });
  });
  it("refuses a different origin and stale settings before selecting a provider", async () => {
    expect((await POST(request({}, undefined, "http://localhost:3003"))).status).toBe(403);
    expect((await POST(request({ revision: "previous" }))).status).toBe(409);
    expect(service.resolve).not.toHaveBeenCalled();
  });
  it("requires both attachment permissions before forwarding content", async () => {
    const file = new File(["private"], "material.txt");
    expect((await POST(request({}, file))).status).toBe(403);
    service.read.mockResolvedValue({ ...settings, attachmentsEnabled: false });
    expect((await POST(request({ share: true }, file))).status).toBe(403);
    expect((await POST(request({ share: true, raw: "private" }))).status).toBe(403);
    expect(service.resolve).not.toHaveBeenCalled();
  });
  it("uses the vision provider for a permitted image without forwarding its filename", async () => {
    const image = new File([Uint8Array.of(137, 80, 78, 71)], "private-name.png", { type: "image/png" });
    service.describeImage.mockResolvedValue({ text: '{"action":"answer","answer":"说明"}' });
    expect((await POST(request({ share: true }, image))).status).toBe(200);
    expect(service.resolve.mock.calls[0][0]).toBe("image");
    expect(service.describeImage.mock.calls[0][2].mimeType).toBe("image/png");
    expect(JSON.stringify(service.describeImage.mock.calls)).not.toContain("private-name");
    expect(service.complete).not.toHaveBeenCalled();
  });
  it("accepts a Home entry but rejects unrelated fields, record IDs, arbitrary routes and writes", async () => {
    const home = { page: "home", fields: [], message: "把今天的设备演示记在快速记录里" };
    const draft = { action: "form", target: "entries", answer: "请核对", fields: { title: "仪器演示", contentMarkdown: "演示仪器" } };
    service.complete.mockResolvedValue({ text: JSON.stringify(draft) });
    expect(await (await POST(request(home))).json()).toEqual(draft);
    expect(service.complete.mock.calls[0][0]).toContain("contentMarkdown");
    for (const invalid of [
      { target: "/entries/new" }, { target: "constructor" }, { target: "projects" }, { action: "save" },
      { fields: { ...draft.fields, experimentId: "other" } }, { fields: { ...draft.fields, occurredAt: "1900-01-01" } },
    ]) {
      service.complete.mockResolvedValue({ text: JSON.stringify({ ...draft, ...invalid }) });
      expect((await POST(request(home))).status).toBe(422);
    }
    service.complete.mockResolvedValue({ text: JSON.stringify({ action: "answer", answer: "说明" }) });
    expect(await (await POST(request(home))).json()).toEqual({ action: "answer", answer: "说明" });
  });
  it("validates both sides of the provider call and cannot forward a write action", async () => {
    service.complete.mockResolvedValue({ text: '{"answer":"ok","action":"save","fields":{"name":"unexpected"}}' });
    expect((await POST(request({}))).status).toBe(422);
    expect(service.gate).toHaveBeenCalledTimes(2);
    service.complete.mockResolvedValue({ text: "普通回答" });
    expect(await (await POST(request({}))).json()).toEqual({ answer: "普通回答", action: "answer" });
  });
});
