import React from "react";
import { ArrowLeft, Check, ChevronDown, FolderKanban, Plus } from "./icons";
import { useAppStore } from "../stores/useAppStore";
import { usePopover } from "../utils/usePopover";

/** The topic a screen is about, and a way to switch. Shown on the map, study and notes. */
export const TopicBar: React.FC = () => {
  const {
    topics,
    activeTopicId,
    activeTopic,
    activeView,
    selectTopic,
    setActiveView,
    setNewTopicModalOpen,
  } = useAppStore();
  const { open, setOpen, ref } = usePopover();

  if (topics.length === 0) return null;

  return (
    <div className="relative z-30 shrink-0 h-[52px] flex items-center gap-1 pl-4 pr-6 border-b border-hairline bg-canvas">
      {activeView === "study" && (
        <button
          type="button"
          onClick={() => setActiveView("roadmap")}
          aria-label="Back to the map"
          title="Back to the map"
          className="btn-icon grid place-items-center h-10 w-10"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
      )}

      <div ref={ref} className="relative min-w-0" data-tour="topic-switcher">
        <button
          type="button"
          aria-expanded={open}
          title="Switch topic"
          onClick={() => setOpen(!open)}
          className="btn-icon flex items-center gap-2.5 h-10 px-2.5 max-w-full"
        >
          <span className="font-editorial text-[18px] font-[650] truncate">
            {activeTopic?.title ?? "Choose a topic"}
          </span>
          <ChevronDown className="h-[18px] w-[18px] shrink-0" />
        </button>

        {open && (
          <div className="drop-menu left-0 w-[360px]">
            <div className="max-h-[50vh] overflow-y-auto">
              {topics.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  aria-pressed={topic.id === activeTopicId}
                  onClick={() => {
                    setOpen(false);
                    if (topic.id !== activeTopicId) void selectTopic(topic.id, { keepView: true });
                  }}
                  className="drop-item"
                >
                  <span className="flex-1 min-w-0 truncate">{topic.title}</span>
                  <span className="font-mono text-xs font-normal text-ink-muted">
                    {topic.mastered_count}/{topic.concept_count}
                  </span>
                  <Check
                    className={`h-[18px] w-[18px] shrink-0 ${topic.id === activeTopicId ? "" : "invisible"}`}
                  />
                </button>
              ))}
            </div>
            <div className="mt-1.5 pt-1.5 border-t border-hairline">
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
                All topics
              </button>
            </div>
          </div>
        )}
      </div>

      {activeTopic && (
        <span className="ml-auto shrink-0 text-[15px] text-ink-muted">
          {activeTopic.mastered_count} of {activeTopic.concept_count} learned
        </span>
      )}
    </div>
  );
};
