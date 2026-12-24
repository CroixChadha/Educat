import React from "react";
import { Loader2, Mic } from "../icons";
import { backendAssetUrl } from "../../api/client";
import { MessageContent } from "../MessageContent";
import { useAppStore } from "../../stores/useAppStore";
import type { Message } from "../../types/api";
import { TUTOR_MODE_META, providerName } from "../../utils/format";

/** What the learner said: a soft box on the right, exactly as typed. */
export const Said: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="self-end max-w-[84%] px-3.5 py-[9px] rounded-[10px] rounded-br-[3px] bg-sidebar dark:bg-elevated text-[16px] leading-normal whitespace-pre-wrap break-words">
    {children}
  </div>
);

/** What the tutor said: plain text across the column, with who said it underneath. */
export const Reply: React.FC<{ note?: React.ReactNode; children: React.ReactNode }> = ({
  note,
  children,
}) => (
  <div className="min-w-0 flex flex-col gap-[9px]">
    <div className="max-w-[66ch] text-[16.5px] leading-[1.58] break-words">{children}</div>
    {note && <span className="text-[14px] text-ink-muted">{note}</span>}
  </div>
);

export const Caret: React.FC = () => (
  <span aria-hidden="true" className="inline-block w-1.5 h-4 ml-0.5 align-middle rounded-sm bg-accent animate-pulse" />
);

export const ChatMessage: React.FC<{
  message: Message;
  onSaveDiagram: (code: string) => void;
}> = ({ message, onSaveDiagram }) => {
  const providers = useAppStore((state) => state.providers);
  const mine = message.role === "user";
  const mode = TUTOR_MODE_META[message.mode]?.label ?? message.mode;

  return (
    <>
      {message.attachments && message.attachments.length > 0 && (
        <div className={`flex flex-wrap gap-2 max-w-[84%] ${mine ? "self-end justify-end" : ""}`}>
          {message.attachments.map((image) => (
            <a
              key={image.id}
              href={backendAssetUrl(image.url)}
              target="_blank"
              rel="noreferrer"
              title={image.file_name}
              className="block rounded-lg overflow-hidden border border-hairline"
            >
              <img
                src={backendAssetUrl(image.url)}
                alt={image.file_name}
                className="h-28 max-w-[220px] object-cover"
              />
            </a>
          ))}
        </div>
      )}
      {mine ? (
        // Not Markdown: "a * b * c" must not turn italic
        <Said>{message.content}</Said>
      ) : (
        <Reply
          note={`${providerName(providers, message.provider)}, ${mode}${
            message.hint_level ? `, hint ${message.hint_level}` : ""
          }`}
        >
          <MessageContent content={message.content} onSaveDiagram={onSaveDiagram} />
        </Reply>
      )}
    </>
  );
};

/** The reply on its way in, or what the tutor is doing until it starts. */
export const Incoming: React.FC<{ content: string; status: string | null }> = ({ content, status }) =>
  content ? (
    <Reply note={status}>
      <MessageContent content={content} streaming />
      <Caret />
    </Reply>
  ) : (
    <p role="status" className="flex items-center gap-2.5 text-[15.5px]">
      <Loader2 className="h-5 w-5" />
      {status}
    </p>
  );

/** A turn in voice mode while it is still being heard and answered. */
export const VoiceTurn: React.FC<{ transcript: string; reply: string; speaker: string }> = ({
  transcript,
  reply,
  speaker,
}) => (
  <>
    {transcript && (
      <Said>
        <Mic className="inline h-[17px] w-[17px] mr-2 align-[-3px]" />
        {transcript}
      </Said>
    )}
    {reply && (
      <Reply note={`${speaker} is speaking`}>
        <MessageContent content={reply} streaming />
        <Caret />
      </Reply>
    )}
  </>
);
