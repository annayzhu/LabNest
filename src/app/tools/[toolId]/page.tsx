import { AiStatusProvider } from "@/components/AiAssistant";
import { notFound } from "next/navigation";
import { labToolManifest } from "@/lib/tool-manifest";
import { ToolFileWorkspace } from "@/components/ToolFileWorkspace";
import { Activity, Binary, Dna, Grid3X3, LayoutGrid } from "lucide-react";
const embeddedIcons = { "free-plate-layout": LayoutGrid, "qpcr-plate-layout": Grid3X3, "cnv-plate-layout": Dna, "qpcr-analysis": Activity, "cnv-analysis": Binary };
type EmbeddedId = keyof typeof embeddedIcons;

export default async function Page({ params }: { params: Promise<{ toolId: string }> }) {
  const { toolId } = await params;
  if (!labToolManifest.some(item => item.id === toolId) || !(toolId in embeddedIcons)) notFound();
  const Icon = embeddedIcons[toolId as EmbeddedId];
  return <AiStatusProvider><ToolFileWorkspace toolId={toolId as EmbeddedId} icon={<Icon className="h-5 w-5 shrink-0 text-moss" strokeWidth={1.7} aria-hidden />} /></AiStatusProvider>;
}
