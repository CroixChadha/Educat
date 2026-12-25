import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Loader2, Trash2 } from "./icons";
import { useAppStore } from "../stores/useAppStore";

/** The last stop before a topic and everything in it is gone. */
export const DeleteTopicDialog: React.FC<{
  topic: { id: string; title: string };
  onClose: () => void;
}> = ({ topic, onClose }) => {
  const { deleteTopic, pushToast } = useAppStore();
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (deleting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleting, onClose]);

  const confirm = async () => {
    setDeleting(true);
    try {
      await deleteTopic(topic.id);
      onClose();
    } catch (err) {
      setDeleting(false);
      pushToast({
        kind: "error",
        title: "Failed to delete topic",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  // On the page itself, so it covers the side menu too
  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-5 app-no-drag"
      onClick={() => !deleting && onClose()}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-topic-title"
        aria-describedby="delete-topic-text"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-[480px] px-[26px] pt-6 pb-[22px] flex flex-col gap-3.5 rounded-2xl border border-ink/55 bg-canvas text-ink shadow-2xl"
      >
        <h2
          id="delete-topic-title"
          className="flex items-center gap-3 font-editorial text-[23px] font-[650] leading-tight tracking-[-0.018em]"
        >
          <AlertTriangle className="h-[26px] w-[26px] shrink-0" />
          Delete “{topic.title}”?
        </h2>
        <p id="delete-topic-text" className="text-[16px] leading-normal">
          This action cannot be undone. Deleting removes everything tied to this topic:
        </p>
        <ul className="list-disc pl-[34px] pr-4 py-3.5 rounded-lg bg-alert-soft text-[15.5px] leading-[1.55]">
          <li>Roadmap modules, concepts, and mastery progress</li>
          <li>Tutor chat sessions and message history</li>
          <li>Personal notes, misconceptions, and saved resources</li>
          <li>Topic reminders and local lab workspace files on disk</li>
        </ul>
        <div className="flex justify-end gap-2.5">
          <button
            type="button"
            autoFocus
            disabled={deleting}
            onClick={onClose}
            className="btn-icon min-h-[46px] px-3.5 text-[16px] font-semibold disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => void confirm()}
            className="btn-second btn-danger btn-lg disabled:opacity-60"
          >
            {deleting ? <Loader2 className="h-5 w-5" /> : <Trash2 className="h-5 w-5" />}
            {deleting ? "Deleting…" : "Delete permanently"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
