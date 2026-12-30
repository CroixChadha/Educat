import React, { useRef, useState } from "react";
import { ArrowRight, ImagePlus, Loader2, Mic, X } from "../icons";
import { backendAssetUrl } from "../../api/client";
import type { ContextEstimate, MessageAttachment, TutorMode } from "../../types/api";

export const ACCEPTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** Above this, warn that a local model may take a while to read the prompt. */
const LARGE_PROMPT_TOKENS = 32_000;

const PLACEHOLDERS: Record<TutorMode, string> = {
  explain: "Ask, or say it back in your own words",
  socratic: "Answer in your own words",
  feynman: "Teach it as if your tutor were new to it",
  lab_coach: "Say what you tried and what you expected",
};

const plural = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n);
}

/** Rough size of what the next message sends, before the new text. */
function describeEstimate(e: ContextEstimate): string {
  const parts = [plural(e.history_messages, "past message")];
  if (e.high_context) {
    parts.push(plural(e.notes_included, "note"), plural(e.lab_files_included, "lab file"));
  } else if (e.history_depth) {
    parts[0] += ` (the last ${e.history_depth} at most)`;
  }
  return `Your next message goes out with ${parts.join(", ")}`;
}

/** Where the learner asks and answers. Takes text, images and, with voice on, speech. */
export const AnswerBox: React.FC<{
  mode: TutorMode;
  text: string;
  onText: (text: string) => void;
  images: MessageAttachment[];
  uploading: boolean;
  maxImages: number;
  onAddImages: (files: FileList | File[]) => void;
  onRemoveImage: (id: string) => void;
  voiceOn: boolean;
  onToggleVoice: () => void;
  estimate: ContextEstimate | null;
  sending: boolean;
  onSend: () => void;
}> = ({
  mode,
  text,
  onText,
  images,
  uploading,
  maxImages,
  onAddImages,
  onRemoveImage,
  voiceOn,
  onToggleVoice,
  estimate,
  sending,
  onSend,
}) => {
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const large = estimate !== null && estimate.estimated_tokens > LARGE_PROMPT_TOKENS;

  return (
    <div className="flex flex-col gap-2">
      {(images.length > 0 || uploading) && (
        <div className="flex flex-wrap items-center gap-2">
          {images.map((image) => (
            <div key={image.id} title={image.file_name} className="relative rounded-lg overflow-hidden border border-hairline">
              <img src={backendAssetUrl(image.url)} alt={image.file_name} className="h-16 w-24 object-cover" />
              <button
                type="button"
                onClick={() => onRemoveImage(image.id)}
                title="Remove image"
                aria-label={`Remove ${image.file_name}`}
                className="absolute top-1 right-1 grid place-items-center h-7 w-7 rounded-md border border-hairline bg-canvas"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
          {uploading && (
            <span role="status" className="inline-flex items-center gap-2 text-[15px] text-ink-muted">
              <Loader2 className="h-[18px] w-[18px]" />
              Adding…
            </span>
          )}
        </div>
      )}

      {large && (
        <p className="px-3 py-2 rounded-lg bg-check-soft text-[14.5px] leading-snug">
          That’s a lot to read. A local model may take a minute or more before it starts answering.
        </p>
      )}

      <div
        onDragOver={(event) => {
          if (Array.from(event.dataTransfer.types).includes("Files")) {
            event.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          setDragging(false);
          onAddImages(event.dataTransfer.files);
        }}
        className={`flex flex-col rounded-[9px] border bg-canvas focus-within:ring-2 focus-within:ring-ink ${
          dragging ? "border-dashed border-ink" : "border-ink/60"
        }`}
      >
        <textarea
          rows={2}
          value={text}
          aria-label="Your question or answer"
          placeholder={PLACEHOLDERS[mode]}
          onChange={(event) => onText(event.target.value)}
          onPaste={(event) => {
            const pasted = Array.from(event.clipboardData.files).filter((f) => f.type.startsWith("image/"));
            if (!pasted.length) return;
            event.preventDefault();
            onAddImages(pasted);
          }}
          onKeyDown={(event) => {
            // Return also picks a word in Japanese or Chinese keyboards; don't send then
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            onSend();
          }}
          className="w-full min-h-[58px] max-h-44 [field-sizing:content] px-3.5 pt-[11px] pb-1 bg-transparent text-[16.5px] leading-normal placeholder:text-ink-muted resize-none outline-none focus-visible:outline-none"
        />
        <div className="pl-1.5 pr-[7px] pb-[7px] flex items-center gap-0.5">
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPTED_IMAGE_TYPES.join(",")}
            multiple
            className="hidden"
            onChange={(event) => {
              if (event.target.files?.length) onAddImages(event.target.files);
              event.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={uploading || images.length >= maxImages}
            title="Add an image. You can also paste or drop one here."
            aria-label="Add an image"
            className="btn-icon grid place-items-center h-10 w-10 disabled:opacity-40"
          >
            <ImagePlus className="h-[21px] w-[21px]" />
          </button>
          <button
            type="button"
            aria-pressed={voiceOn}
            onClick={onToggleVoice}
            title={voiceOn ? "Turn voice off" : "Talk instead of typing"}
            aria-label="Voice"
            className={`btn-icon grid place-items-center h-10 w-10 ${voiceOn ? "!bg-pick" : ""}`}
          >
            <Mic className="h-[21px] w-[21px]" />
          </button>
          {estimate && (
            <span
              title={describeEstimate(estimate)}
              className="ml-1.5 min-w-0 truncate text-[14px] text-ink-muted max-[1180px]:hidden"
            >
              Sends about {formatTokens(estimate.estimated_tokens)} tokens
            </span>
          )}
          <button
            type="button"
            disabled={sending || uploading || (!text.trim() && images.length === 0)}
            onClick={onSend}
            title="Return sends. Shift and Return starts a new line."
            className="btn-main btn-lg ml-auto !min-h-[42px] !pt-[7px] !pb-2.5 disabled:opacity-50"
          >
            Send
            {sending ? <Loader2 className="h-[18px] w-[18px]" /> : <ArrowRight className="h-[17px] w-[17px]" />}
          </button>
        </div>
      </div>
    </div>
  );
};
