import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import type { TopicSummary } from "../types/api";

/** Write a topic out as Markdown for Obsidian, and say where it went. */
export async function exportTopic(topic: Pick<TopicSummary, "id" | "title">): Promise<void> {
  const { pushToast } = useAppStore.getState();
  try {
    const result = await api.exportTopic(topic.id);
    const desktop = window.learningDesktop;
    pushToast(
      {
        kind: "success",
        title: `Exported ${topic.title}`,
        description: `${result.files.length} files written to ${result.export_dir}`,
        action: desktop
          ? { label: "Open folder", onClick: () => void desktop.openPath(result.export_dir) }
          : undefined,
      },
      7000
    );
  } catch (err) {
    pushToast({
      kind: "error",
      title: "Export failed",
      description: err instanceof Error ? err.message : "Unknown error",
    });
  }
}
