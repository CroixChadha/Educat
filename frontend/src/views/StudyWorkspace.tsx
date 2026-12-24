import React, { useState } from "react";
import { Plus } from "../components/icons";
import { CardSuggestModal } from "../components/CardSuggestModal";
import { LabPane } from "../components/learn/LabPane";
import { TutorPane } from "../components/learn/TutorPane";
import { useAppStore } from "../stores/useAppStore";
import type { RecallCardSource } from "../types/api";

/** Learn: the tutor on the left, a lab on the right, both about the same concept. */
export const StudyWorkspace: React.FC = () => {
  const { activeConceptId, activeTopic, setNewTopicModalOpen } = useAppStore();
  const [cardsFrom, setCardsFrom] = useState<RecallCardSource | null>(null);

  if (!activeTopic) {
    return (
      <div className="h-full p-8 flex flex-col items-center justify-center gap-3 bg-sidebar text-center">
        <h1 className="font-editorial text-[30px] font-[650] leading-tight tracking-[-0.024em]">
          Nothing to learn yet
        </h1>
        <p className="max-w-[56ch] text-[16.5px] leading-normal">
          Make a topic first. Then your tutor and your labs are here.
        </p>
        <button type="button" onClick={() => setNewTopicModalOpen(true)} className="btn-main btn-lg mt-3">
          <Plus className="h-5 w-5" />
          New topic
        </button>
      </div>
    );
  }

  const concept = activeTopic.concepts.find((c) => c.id === activeConceptId);

  return (
    <div className="h-full flex text-ink">
      <TutorPane topic={activeTopic} onSuggestCards={() => setCardsFrom("tutor")} />
      <LabPane onSuggestCards={() => setCardsFrom("lab")} />
      {concept && cardsFrom && (
        <CardSuggestModal
          open={true}
          conceptId={concept.id}
          conceptTitle={concept.title}
          source={cardsFrom}
          onClose={() => setCardsFrom(null)}
        />
      )}
    </div>
  );
};
