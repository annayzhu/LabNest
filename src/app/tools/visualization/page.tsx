export const dynamic = "force-dynamic";
import type { Metadata } from "next";
import Link from "next/link";
import { AiAssistantButton, AiStatusProvider } from "@/components/AiAssistant";
import { VisualizationMigration } from "@/components/VisualizationMigration";
import { visualizationStudioUrl } from "@/lib/visualization-link";

export const metadata: Metadata = {
  title: "Visualization Studio · LabNest",
  description: "Configurable, publication-ready scientific visualization workspace.",
};

export default function VisualizationStudioPage() {
  // This page may immediately leave LabNest; avoid starting sidebar prefetches.
  return (
    <AiStatusProvider><main className="ln-visualization-migration min-h-dvh bg-surface">
      <header className="flex items-center justify-between border-b border-hairline px-4 py-2">
        <Link href="/tools" prefetch={false} className="focus-ring inline-flex min-h-11 items-center text-sm text-moss">Back to tools</Link>
        <AiAssistantButton />
      </header>
      <VisualizationMigration url={visualizationStudioUrl(process.env.VISUALIZATION_STUDIO_URL)} />
    </main></AiStatusProvider>
  );
}
