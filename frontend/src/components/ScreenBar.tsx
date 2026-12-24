import React from "react";
import { ArrowLeft, Check, ChevronDown, FolderKanban, Plus } from "./icons";
import { ModelPicker } from "./ModelPicker";
import { useAppStore } from "../stores/useAppStore";
import type { NavView } from "../types/api";
import { usePopover } from "../utils/usePopover";

const TITLES: Partial<Record<NavView, string>> = {
  topics: "Topics",
  review: "Practice",
  recall: "Recall",
  reminders: "Reminders",
  settings: "Settings",
};

/** Along the top of every screen but home: what you're looking at, and the model in use.
 *  It is also what you drag the window by. */
export const ScreenBar: React.FC = () => {
  const { activeTopic, activeView, topics, setActiveView } = useAppStore();
  const title = TITLES[activeView];

  return (
    <header className="relative z-30 shrink-0 h-[58px] flex items-center gap-1 pl-4 pr-4 border-b border-hairline bg-canvas app-drag-region">
      {activeView === "study" && topics.length > 0 && (
        <button
          type="button"
          onClick={() => setActiveView("roadmap")}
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
      <div className="ml-auto flex items-center gap-4 shrink-0">
        {!title && activeTopic && (
          <span className="text-[15px] text-ink-muted">
            {activeTopic.mastered_count} of {activeTopic.concept_count} learned
          </span>
        )}
        <ModelPicker />
      </div>
    </header>
  );
};

const TopicSwitcher: React.FC = () => {
  const { topics, activeTopicId, activeTopic, selectTopic, setActiveView, setNewTopicModalOpen } =
    useAppStore();
  const { open, setOpen, ref } = usePopover();

  return (
    <div ref={ref} className="relative min-w-0 app-no-drag" data-tour="topic-switcher">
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
  );
};
