import React, { useState } from "react";
import { ArrowLeft, ChevronDown, Download, FolderKanban, Loader2, Plus, Search, Trash2 } from "./icons";
import { DeleteTopicDialog } from "./DeleteTopicDialog";
import { ModelPicker } from "./ModelPicker";
import { useAppStore } from "../stores/useAppStore";
import type { NavView } from "../types/api";
import { exportTopic } from "../utils/exportTopic";
import { formatRelativeTime } from "../utils/format";
import { usePopover } from "../utils/usePopover";

const TITLES: Partial<Record<NavView, string>> = {
  review: "Practice",
  recall: "Recall",
  reminders: "Reminders",
  settings: "Settings",
};

/** Along the top of every screen but home: what you're looking at, and the model in use.
 *  It is also what you drag the window by. */
export const ScreenBar: React.FC = () => {
  const { activeTopic, activeView, topics, setActiveView } = useAppStore();
  const title = TITLES[activeView] ?? (topics.length === 0 && activeView === "topics" ? "Topics" : undefined);
  const onTopics = activeView === "topics";

  return (
    <header className="relative z-30 shrink-0 h-[58px] flex items-center gap-1 pl-4 pr-4 border-b border-hairline bg-canvas app-drag-region">
      {activeView === "study" && topics.length > 0 && (
        <button
          type="button"
          onClick={() => setActiveView("topics")}
          aria-label="Back to the map"
          title="Back to the map"
          className="btn-icon app-no-drag grid place-items-center h-10 w-10 shrink-0"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
      )}
      {title ? (
        <span className="px-2.5 font-editorial text-[18px] font-[650]">{title}</span>
      ) : (
        topics.length > 0 && <TopicSwitcher />
      )}
      {onTopics && <Learned />}
      <div className="ml-auto flex items-center gap-1.5 shrink-0">
        {onTopics && topics.length > 0 && (
          <>
            <TopicActions />
            <span aria-hidden="true" className="w-px h-[26px] mx-1.5 bg-hairline" />
          </>
        )}
        {!title && !onTopics && activeTopic && (
          <span className="mr-2.5">
            <Learned />
          </span>
        )}
        <ModelPicker />
      </div>
    </header>
  );
};

const Learned: React.FC = () => {
  const activeTopic = useAppStore((state) => state.activeTopic);
  if (!activeTopic) return null;
  return (
    <span className="shrink-0 text-[15px] text-ink-muted">
      {activeTopic.mastered_count} of {activeTopic.concept_count} learned
    </span>
  );
};

const TopicActions: React.FC = () => {
  const { activeTopic, setNewTopicModalOpen } = useAppStore();
  const [exporting, setExporting] = useState(false);
  const button =
    "btn-icon app-no-drag min-h-[42px] px-3 inline-flex items-center gap-2 text-[15.5px] font-medium disabled:opacity-50";

  return (
    <>
      <button type="button" onClick={() => setNewTopicModalOpen(true)} className={button}>
        <Plus className="h-[18px] w-[18px]" />
        New topic
      </button>
      <button
        type="button"
        disabled={!activeTopic || exporting}
        title="Export to Obsidian"
        onClick={() => {
          if (!activeTopic) return;
          setExporting(true);
          void exportTopic(activeTopic).finally(() => setExporting(false));
        }}
        className={button}
      >
        {exporting ? (
          <Loader2 className="h-[19px] w-[19px]" />
        ) : (
          <Download className="h-[19px] w-[19px]" />
        )}
        Export
      </button>
    </>
  );
};

/** The topic's name. Opens a menu to find another one; on the Topics screen also to delete it. */
const TopicSwitcher: React.FC = () => {
  const {
    activeTopic,
    activeTopicId,
    activeView,
    topics,
    selectTopic,
    setActiveView,
    setNewTopicModalOpen,
  } = useAppStore();
  const { open, setOpen, ref } = usePopover();
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  const onTopics = activeView === "topics";

  const wanted = query.trim().toLowerCase();
  const found = topics.filter(
    (t) => t.title.toLowerCase().includes(wanted) || t.goal.toLowerCase().includes(wanted)
  );
  const choose = (topicId: string) => {
    setOpen(false);
    if (topicId !== activeTopicId) void selectTopic(topicId, { keepView: true });
  };

  return (
    <div ref={ref} className="relative min-w-0 app-no-drag">
      <button
        type="button"
        aria-expanded={open}
        title="Switch topic"
        onClick={() => {
          setQuery("");
          setOpen(!open);
        }}
        className="btn-icon flex items-center gap-2.5 h-[42px] px-2.5 max-w-full"
      >
        <span
          className={`font-editorial font-[650] truncate ${onTopics ? "text-[21px] tracking-[-0.018em]" : "text-[18px]"}`}
        >
          {activeTopic?.title ?? "Choose a topic"}
        </span>
        <ChevronDown className="h-5 w-5 shrink-0" />
      </button>

      {open && (
        <div className="drop-menu left-0 w-[420px]">
          <label className="mb-1.5 h-11 px-2.5 flex items-center gap-[11px] border-b border-hairline">
            <Search className="h-5 w-5 shrink-0" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && wanted && found[0]) choose(found[0].id);
              }}
              placeholder="Find a topic"
              aria-label="Find a topic"
              className="flex-1 min-w-0 bg-transparent text-[15.5px] placeholder:text-ink-muted outline-none focus-visible:outline-none"
            />
          </label>
          <div className="max-h-[50vh] overflow-y-auto">
            {found.map((topic) => {
              const current = topic.id === activeTopicId;
              return (
                <button
                  key={topic.id}
                  type="button"
                  aria-current={current ? "true" : undefined}
                  onClick={() => choose(topic.id)}
                  className={`drop-item ${current ? "bg-pick hover:!bg-pick" : ""}`}
                >
                  <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <span className="truncate">{topic.title}</span>
                    {topic.goal && (
                      <span className={`truncate text-[14px] font-normal ${current ? "" : "text-ink-muted"}`}>
                        {topic.goal}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 flex flex-col items-end gap-0.5 font-normal">
                    <span className="font-mono text-[14px]">
                      {topic.mastered_count}/{topic.concept_count}
                    </span>
                    <span className={`text-[14px] ${current ? "" : "text-ink-muted"}`}>
                      {topic.last_studied_at ? formatRelativeTime(topic.last_studied_at) : "Not started"}
                    </span>
                  </span>
                </button>
              );
            })}
            {found.length === 0 && (
              <p className="px-2.5 py-3 text-[15px] text-ink-muted">No topic matches “{query.trim()}”.</p>
            )}
          </div>
          <div className="mt-1.5 pt-1.5 border-t border-hairline">
            {onTopics ? (
              activeTopic && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setDeleting({ id: activeTopic.id, title: activeTopic.title });
                  }}
                  className="drop-item"
                >
                  <Trash2 className="h-[21px] w-[21px] shrink-0" />
                  <span className="min-w-0 truncate">Delete {activeTopic.title}</span>
                </button>
              )
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setNewTopicModalOpen(true);
                  }}
                  className="drop-item"
                >
                  <Plus className="h-5 w-5 shrink-0" />
                  New topic
                </button>
                <button type="button" onClick={() => setActiveView("topics")} className="drop-item">
                  <FolderKanban className="h-5 w-5 shrink-0" />
                  See the map
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {deleting && <DeleteTopicDialog topic={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
};
