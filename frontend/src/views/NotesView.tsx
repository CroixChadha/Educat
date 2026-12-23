import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import type { NoteSearchResult, ResourceType } from "../types/api";
import { RESOURCE_STATUS_META, formatRelativeTime } from "../utils/format";

/** Only http(s) links are clickable; blocks javascript: and other schemes. */
function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

type NotesTab = "notes" | "misconceptions" | "resources";

export const NotesView: React.FC = () => {
  const {
    activeTopic,
    activeConceptId,
    notes,
    misconceptions,
    resources,
    setActiveConceptId,
    setNotes,
    setMisconceptions,
    setResources,
    selectTopic,
    pushToast,
    setNewTopicModalOpen,
  } = useAppStore();

  const [tab, setTab] = useState<NotesTab>("notes");

  // Concept Note editor state
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  // Live FTS5 search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<NoteSearchResult[]>([]);

  // Misconceptions state
  const [misFilter, setMisFilter] = useState<"all" | "open" | "resolved">("all");
  const [newMisConceptId, setNewMisConceptId] = useState("");
  const [newMisDesc, setNewMisDesc] = useState("");
  const [newMisNote, setNewMisNote] = useState("");
  const [addingMis, setAddingMis] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolveDraft, setResolveDraft] = useState("");

  // Resources state
  const [resTitle, setResTitle] = useState("");
  const [resUrl, setResUrl] = useState("");
  const [resType, setResType] = useState<ResourceType>("article");
  const [addingRes, setAddingRes] = useState(false);

  const selectedConcept = useMemo(() => {
    if (!activeTopic) return null;
    return (
      activeTopic.concepts.find((c) => c.id === activeConceptId) ??
      activeTopic.concepts[0] ??
      null
    );
  }, [activeTopic, activeConceptId]);

  const currentNote = useMemo(() => {
    if (!selectedConcept) return null;
    return notes.find((n) => n.concept_id === selectedConcept.id) ?? null;
  }, [notes, selectedConcept]);

  // Sync editor fields when concept or notes list changes
  useEffect(() => {
    if (!selectedConcept) {
      setNoteTitle("");
      setNoteBody("");
      return;
    }
    setNoteTitle(currentNote?.title ?? selectedConcept.title);
    setNoteBody(currentNote?.markdown_body ?? "");
  }, [selectedConcept, currentNote]);

  useEffect(() => {
    if (selectedConcept && !newMisConceptId) {
      setNewMisConceptId(selectedConcept.id);
    }
  }, [selectedConcept, newMisConceptId]);

  // Debounced live FTS5 search
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      api
        .searchNotes(q)
        .then((res) => setSearchResults(res))
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const handleSaveNote = async () => {
    if (!selectedConcept || savingNote) return;
    setSavingNote(true);
    try {
      const saved = await api.saveConceptNote(selectedConcept.id, {
        title: noteTitle.trim() || selectedConcept.title,
        markdown_body: noteBody,
      });
      const exists = notes.some((n) => n.concept_id === saved.concept_id);
      setNotes(
        exists
          ? notes.map((n) => (n.concept_id === saved.concept_id ? saved : n))
          : [saved, ...notes]
      );
      pushToast({ kind: "success", title: `Saved note for "${selectedConcept.title}"` }, 2500);
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not save note",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setSavingNote(false);
    }
  };

  const handleAddMisconception = async (e: React.FormEvent) => {
    e.preventDefault();
    const conceptId = newMisConceptId || selectedConcept?.id;
    if (!conceptId || !newMisDesc.trim() || addingMis) return;
    setAddingMis(true);
    try {
      const created = await api.createMisconception(conceptId, {
        description: newMisDesc.trim(),
        resolution_note: newMisNote.trim() || undefined,
      });
      setMisconceptions([created, ...misconceptions]);
      setNewMisDesc("");
      setNewMisNote("");
      pushToast({ kind: "success", title: "Misconception logged" });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to log misconception",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setAddingMis(false);
    }
  };

  const handleToggleResolve = async (id: string, resolved: boolean, resolutionNote?: string) => {
    try {
      const updated = await api.updateMisconception(id, {
        resolved,
        resolution_note: resolutionNote,
      });
      setMisconceptions(misconceptions.map((m) => (m.id === id ? updated : m)));
      setResolvingId(null);
      setResolveDraft("");
      pushToast({
        kind: resolved ? "success" : "info",
        title: resolved ? "Misconception resolved" : "Misconception reopened",
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Update failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const handleAddResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTopic || !resTitle.trim() || !resUrl.trim() || addingRes) return;
    setAddingRes(true);
    try {
      const created = await api.createResource(activeTopic.id, {
        title: resTitle.trim(),
        url: resUrl.trim(),
        resource_type: resType,
        status: "todo",
      });
      setResources([created, ...resources]);
      setResTitle("");
      setResUrl("");
      pushToast({ kind: "success", title: "Resource added" });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to add resource",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setAddingRes(false);
    }
  };

  const handleCycleResourceStatus = async (id: string, currentStatus: "todo" | "in_progress" | "done") => {
    const next = RESOURCE_STATUS_META[currentStatus].next;
    try {
      const updated = await api.updateResource(id, { status: next });
      setResources(resources.map((r) => (r.id === id ? updated : r)));
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not update resource",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const handleDeleteResource = async (id: string) => {
    try {
      await api.deleteResource(id);
      setResources(resources.filter((r) => r.id !== id));
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not delete resource",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  if (!activeTopic) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-canvas">
        <div className="h-14 w-14 rounded-2xl bg-accent/10 border border-accent/25 flex items-center justify-center mb-4">
          <BookOpen className="h-7 w-7 text-accent" />
        </div>
        <h3 className="font-editorial text-xl font-semibold text-ink">No Topic Selected</h3>
        <p className="mt-1.5 text-xs text-ink-muted max-w-sm leading-relaxed">
          Create or select a topic to write concept notes, track misconceptions, and curate
          learning resources.
        </p>
        <button
          type="button"
          onClick={() => setNewTopicModalOpen(true)}
          className="mt-5 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
        >
          Create Topic
        </button>
      </div>
    );
  }

  const openMisCount = misconceptions.filter((m) => !m.resolved).length;
  const filteredMisconceptions = misconceptions.filter((m) => {
    if (misFilter === "open") return !m.resolved;
    if (misFilter === "resolved") return m.resolved;
    return true;
  });

  const conceptTitleMap = new Map(activeTopic.concepts.map((c) => [c.id, c.title]));

  return (
    <div className="h-full flex flex-col overflow-hidden bg-canvas">
      {/* Sub-navigation tabs */}
      <div className="shrink-0 px-6 py-3 border-b border-hairline bg-sidebar/70 flex items-center justify-between gap-4">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setTab("notes")}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
              tab === "notes"
                ? "bg-card text-ink border-hairline shadow-sm"
                : "bg-transparent text-ink-muted border-transparent hover:text-ink hover:bg-elevated/70"
            }`}
          >
            <BookOpen className={`h-3.5 w-3.5 ${tab === "notes" ? "text-accent" : ""}`} />
            Concept Notes ({notes.length})
          </button>

          <button
            type="button"
            onClick={() => setTab("misconceptions")}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
              tab === "misconceptions"
                ? "bg-card text-ink border-hairline shadow-sm"
                : "bg-transparent text-ink-muted border-transparent hover:text-ink hover:bg-elevated/70"
            }`}
          >
            <AlertCircle
              className={`h-3.5 w-3.5 ${
                tab === "misconceptions" ? "text-amber-600 dark:text-amber-400" : ""
              }`}
            />
            Misconception Ledger
            {openMisCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-600/25 dark:border-amber-400/30 font-semibold">
                {openMisCount} open
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab("resources")}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
              tab === "resources"
                ? "bg-card text-ink border-hairline shadow-sm"
                : "bg-transparent text-ink-muted border-transparent hover:text-ink hover:bg-elevated/70"
            }`}
          >
            <Link2
              className={`h-3.5 w-3.5 ${
                tab === "resources" ? "text-emerald-600 dark:text-emerald-400" : ""
              }`}
            />
            Curated Resources ({resources.length})
          </button>
        </div>
      </div>

      {/* TAB 1: Concept Notes + Live FTS5 Search */}
      {tab === "notes" && (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-hairline">
          {/* Left column: FTS5 Search + Concepts list */}
          <div className="lg:col-span-4 xl:col-span-3 flex flex-col min-h-0 bg-sidebar/50">
            <div className="p-3.5 border-b border-hairline">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-ink-faint absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search all notes…"
                  className="w-full rounded-xl bg-card border border-hairline pl-8 pr-7 py-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {searchQuery.trim() ? (
                <>
                  <div className="px-2 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                    <span>Search Results ({searchResults.length})</span>
                    {searching && <Loader2 className="h-3 w-3 animate-spin text-accent" />}
                  </div>
                  {searchResults.length === 0 && !searching ? (
                    <p className="px-2 py-6 text-xs text-ink-faint text-center">
                      No matching notes found.
                    </p>
                  ) : (
                    searchResults.map((res) => (
                      <button
                        key={res.id}
                        type="button"
                        onClick={() => {
                          if (res.topic_id !== activeTopic.id) {
                            void selectTopic(res.topic_id, {
                              keepView: true,
                              conceptId: res.concept_id,
                            });
                          } else {
                            setActiveConceptId(res.concept_id);
                          }
                          setSearchQuery("");
                        }}
                        className="w-full text-left p-3 rounded-xl bg-card hover:bg-elevated border border-hairline transition-colors shadow-sm"
                      >
                        <p className="font-editorial text-xs font-semibold text-accent truncate">
                          {res.title}
                        </p>
                        <p className="mt-1 text-[11px] text-ink-muted line-clamp-2 leading-relaxed">
                          {res.snippet || res.markdown_body}
                        </p>
                      </button>
                    ))
                  )}
                </>
              ) : (
                <>
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                    Topic Concepts
                  </div>
                  {activeTopic.concepts.map((concept) => {
                    const hasNote = notes.some((n) => n.concept_id === concept.id);
                    const isSelected = selectedConcept?.id === concept.id;
                    return (
                      <button
                        key={concept.id}
                        type="button"
                        onClick={() => setActiveConceptId(concept.id)}
                        className={`w-full text-left px-3 py-2 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                          isSelected
                            ? "bg-accent/10 border-accent/35 text-accent font-medium"
                            : "bg-transparent border-transparent text-ink-muted hover:text-ink hover:bg-elevated/70"
                        }`}
                      >
                        <span className="text-xs truncate">{concept.title}</span>
                        {hasNote && (
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </div>

          {/* Right column: Markdown Note Editor */}
          <div className="lg:col-span-8 xl:col-span-9 flex flex-col min-h-0 p-6 gap-4 bg-canvas">
            {selectedConcept ? (
              <>
                <div className="flex items-center justify-between gap-4">
                  <input
                    type="text"
                    value={noteTitle}
                    onChange={(e) => setNoteTitle(e.target.value)}
                    placeholder="Note title…"
                    className="flex-1 bg-transparent font-editorial text-2xl font-semibold text-ink placeholder:text-ink-faint focus:outline-none border-b border-transparent focus:border-accent/50 pb-1"
                  />
                  <div className="flex items-center gap-3 shrink-0">
                    {currentNote && (
                      <span className="text-[11px] text-ink-faint">
                        Updated {formatRelativeTime(currentNote.updated_at)}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={savingNote}
                      onClick={() => void handleSaveNote()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-50 transition-colors"
                    >
                      {savingNote ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      Save Note
                    </button>
                  </div>
                </div>

                <textarea
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                      e.preventDefault();
                      void handleSaveNote();
                    }
                  }}
                  placeholder={`Write durable Markdown notes for "${selectedConcept.title}"…\n\nTip: Export to Obsidian anytime from the top bar to preserve [[wikilinks]] and Mermaid DAGs.`}
                  className="flex-1 w-full rounded-2xl bg-card border border-hairline shadow-sm p-5 font-mono text-[13px] leading-relaxed text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent/50 resize-none"
                />
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-ink-faint">
                Select a concept to edit its note.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Misconception Ledger */}
      {tab === "misconceptions" && (
        <div className="flex-1 overflow-y-auto p-6 lg:p-8 max-w-5xl w-full mx-auto space-y-6">
          {/* Add Misconception Form */}
          <form
            onSubmit={(e) => void handleAddMisconception(e)}
            className="rounded-2xl bg-card border border-hairline shadow-sm p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h3 className="font-editorial text-base font-semibold text-ink">
                Log a Mental Model Gap or Misconception
              </h3>
              <select
                value={newMisConceptId || selectedConcept?.id || ""}
                onChange={(e) => setNewMisConceptId(e.target.value)}
                className="rounded-xl bg-canvas border border-hairline px-3 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
              >
                {activeTopic.concepts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>

            <textarea
              rows={2}
              value={newMisDesc}
              onChange={(e) => setNewMisDesc(e.target.value)}
              placeholder="What assumption or intuition turned out to be wrong?"
              className="w-full rounded-xl bg-canvas border border-hairline px-3.5 py-2.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent resize-none"
            />

            <div className="flex items-center gap-2.5">
              <input
                type="text"
                value={newMisNote}
                onChange={(e) => setNewMisNote(e.target.value)}
                placeholder="Optional initial correction / mental model note…"
                className="flex-1 rounded-xl bg-canvas border border-hairline px-3.5 py-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
              />
              <button
                type="submit"
                disabled={addingMis || !newMisDesc.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-50 transition-colors shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Log Entry
              </button>
            </div>
          </form>

          {/* Filter pills */}
          <div className="flex items-center gap-2">
            {(["all", "open", "resolved"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setMisFilter(f)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium capitalize border transition-colors ${
                  misFilter === f
                    ? "bg-accent/10 text-accent border-accent/35"
                    : "bg-card text-ink-muted border-hairline hover:text-ink hover:bg-elevated"
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          {/* Misconceptions List */}
          {filteredMisconceptions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-hairline bg-card p-10 text-center text-xs text-ink-faint">
              No misconceptions in this filter.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredMisconceptions.map((item) => {
                const isResolving = resolvingId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border p-5 space-y-3 shadow-sm ${
                      item.resolved
                        ? "bg-card/75 border-emerald-600/20 dark:border-emerald-400/25"
                        : "bg-card border-amber-600/25 dark:border-amber-400/30"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              item.resolved
                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30"
                                : "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/25 dark:border-amber-400/30"
                            }`}
                          >
                            {item.resolved ? "Resolved" : "Open"}
                          </span>
                          <span className="text-[11px] text-accent font-medium">
                            {conceptTitleMap.get(item.concept_id) ?? "Concept"}
                          </span>
                          <span className="text-[10px] text-ink-faint">
                            {formatRelativeTime(item.created_at)}
                          </span>
                        </div>
                        <p className="font-editorial text-[14px] text-ink leading-relaxed">
                          {item.description}
                        </p>
                      </div>

                      {item.resolved ? (
                        <button
                          type="button"
                          onClick={() => void handleToggleResolve(item.id, false)}
                          className="px-3 py-1 rounded-xl text-[11px] font-medium text-ink-muted hover:text-ink bg-elevated hover:bg-sidebar border border-hairline shrink-0 transition-colors"
                        >
                          Reopen
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setResolvingId(item.id);
                            setResolveDraft(item.resolution_note || "");
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-medium bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-600/25 dark:border-emerald-400/30 shrink-0 transition-colors"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Mark Resolved
                        </button>
                      )}
                    </div>

                    {item.resolution_note && !isResolving && (
                      <div className="rounded-xl bg-emerald-500/10 border border-emerald-600/20 dark:border-emerald-400/25 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
                        <span className="text-[10px] uppercase tracking-wider text-emerald-700 dark:text-emerald-400 font-semibold mr-2">
                          Resolution:
                        </span>
                        {item.resolution_note}
                      </div>
                    )}

                    {isResolving && (
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={resolveDraft}
                          onChange={(e) => setResolveDraft(e.target.value)}
                          placeholder="Explain the corrected mental model…"
                          className="flex-1 rounded-xl bg-canvas border border-emerald-600/40 dark:border-emerald-400/40 px-3 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() =>
                            void handleToggleResolve(item.id, true, resolveDraft.trim())
                          }
                          className="px-3.5 py-1.5 rounded-xl text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setResolvingId(null)}
                          className="px-2.5 py-1.5 rounded-xl text-xs text-ink-muted hover:text-ink"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Curated Resources */}
      {tab === "resources" && (
        <div className="flex-1 overflow-y-auto p-6 lg:p-8 max-w-5xl w-full mx-auto space-y-6">
          <form
            onSubmit={(e) => void handleAddResource(e)}
            className="rounded-2xl bg-card border border-hairline shadow-sm p-5 grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end"
          >
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-ink-muted mb-1">Title</label>
              <input
                type="text"
                value={resTitle}
                onChange={(e) => setResTitle(e.target.value)}
                placeholder="Official Docs / Deep Dive"
                className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
              />
            </div>
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-ink-muted mb-1">URL</label>
              <input
                type="url"
                value={resUrl}
                onChange={(e) => setResUrl(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-medium text-ink-muted mb-1">Type</label>
              <select
                value={resType}
                onChange={(e) => setResType(e.target.value as ResourceType)}
                className="w-full rounded-xl bg-canvas border border-hairline px-2.5 py-2 text-xs text-ink focus:outline-none focus:border-accent"
              >
                <option value="doc">Doc</option>
                <option value="article">Article</option>
                <option value="video">Video</option>
                <option value="book">Book</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={addingRes || !resTitle.trim() || !resUrl.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-50 transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
          </form>

          {resources.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-hairline bg-card p-10 text-center text-xs text-ink-faint">
              No curated resources saved for this topic yet.
            </div>
          ) : (
            <div className="space-y-3">
              {resources.map((res) => {
                const statusMeta = RESOURCE_STATUS_META[res.status] ?? RESOURCE_STATUS_META.todo;
                return (
                  <div
                    key={res.id}
                    className="rounded-2xl bg-card border border-hairline shadow-sm px-5 py-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2.5">
                        <span className="px-2 py-0.5 rounded-md bg-elevated text-[10px] font-semibold uppercase tracking-wider text-ink-muted border border-hairline">
                          {res.resource_type}
                        </span>
                        <a
                          href={isWebUrl(res.url) ? res.url : undefined}
                          target="_blank"
                          rel="noreferrer"
                          className="font-editorial text-sm font-semibold text-ink hover:text-accent inline-flex items-center gap-1.5 truncate transition-colors"
                        >
                          <span className="truncate">{res.title}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-ink-faint" />
                        </a>
                      </div>
                      <p className="mt-1 text-[11px] text-ink-faint truncate">{res.url}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCycleResourceStatus(res.id, res.status)}
                        title="Click to cycle status: To Do → In Progress → Done"
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteResource(res.id)}
                        title="Delete resource"
                        className="p-1.5 rounded-lg text-ink-faint hover:text-rose-700 dark:hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
