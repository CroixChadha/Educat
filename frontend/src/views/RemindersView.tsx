import React, { useState } from "react";
import {
  Bell,
  BellRing,
  Brain,
  Check,
  Clock,
  Edit3,
  Loader2,
  Plus,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import type { Reminder, ReminderScheduleType } from "../types/api";
import {
  DEFAULT_WEEKLY_DAYS,
  WEEKDAY_LABELS,
  formatDateTime,
  formatRelativeTime,
  formatWeekdays,
} from "../utils/format";

const SCHEDULE_TYPE_OPTIONS: { id: ReminderScheduleType; label: string }[] = [
  { id: "once", label: "Once" },
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "inactivity", label: "Inactivity" },
  { id: "review_due", label: "Recall Due" },
];

interface ReminderFormState {
  title: string;
  message: string;
  topic_id: string;
  schedule_type: ReminderScheduleType;
  time_of_day: string;
  days_of_week: number[];
  inactivity_hours: number;
  once_datetime: string;
  enabled: boolean;
}

function defaultForm(activeTopicId: string | null): ReminderFormState {
  return {
    title: "",
    message: "Time for a focused 25-minute mastery block.",
    topic_id: activeTopicId ?? "",
    schedule_type: "weekly",
    time_of_day: "09:00",
    days_of_week: [...DEFAULT_WEEKLY_DAYS], // [1, 3, 5] Mon, Wed, Fri
    inactivity_hours: 48,
    once_datetime: "",
    enabled: true,
  };
}

export const RemindersView: React.FC = () => {
  const {
    topics,
    activeTopicId,
    reminders,
    setReminders,
    pushToast,
  } = useAppStore();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ReminderFormState>(() => defaultForm(activeTopicId));
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const topicTitleMap = new Map(topics.map((t) => [t.id, t.title]));

  const toggleWeekday = (dayIndex: number) => {
    setForm((prev) => {
      const exists = prev.days_of_week.includes(dayIndex);
      const next = exists
        ? prev.days_of_week.filter((d) => d !== dayIndex)
        : [...prev.days_of_week, dayIndex].sort((a, b) => a - b);
      return { ...prev, days_of_week: next };
    });
  };

  const startEdit = (rem: Reminder) => {
    setEditingId(rem.id);
    let localDt = "";
    if (rem.schedule_type === "once" && rem.next_run_at) {
      const d = new Date(rem.next_run_at);
      if (!Number.isNaN(d.getTime())) {
        const pad = (n: number) => String(n).padStart(2, "0");
        localDt = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
          d.getHours()
        )}:${pad(d.getMinutes())}`;
      }
    }
    setForm({
      title: rem.title,
      message: rem.message,
      topic_id: rem.topic_id ?? "",
      schedule_type: rem.schedule_type,
      time_of_day: rem.time_of_day ?? "09:00",
      days_of_week:
        rem.days_of_week && rem.days_of_week.length > 0
          ? [...rem.days_of_week]
          : [...DEFAULT_WEEKLY_DAYS],
      inactivity_hours: rem.inactivity_hours ?? 48,
      once_datetime: localDt,
      enabled: rem.enabled,
    });
  };

  const resetForm = () => {
    setEditingId(null);
    setForm(defaultForm(activeTopicId));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || saving) return;

    const payload = {
      topic_id: form.topic_id || null,
      title: form.title.trim(),
      message: form.message.trim(),
      schedule_type: form.schedule_type,
      time_of_day:
        form.schedule_type === "daily" ||
        form.schedule_type === "weekly" ||
        (form.schedule_type === "once" && !form.once_datetime)
          ? form.time_of_day
          : null,
      days_of_week:
        form.schedule_type === "weekly"
          ? form.days_of_week.length > 0
            ? form.days_of_week
            : [...DEFAULT_WEEKLY_DAYS]
          : [],
      inactivity_hours:
        form.schedule_type === "inactivity" ? Math.max(1, form.inactivity_hours) : null,
      next_run_at:
        form.schedule_type === "once" && form.once_datetime
          ? new Date(form.once_datetime).toISOString()
          : null,
      enabled: form.enabled,
    };

    setSaving(true);
    try {
      if (editingId) {
        const updated = await api.updateReminder(editingId, payload);
        setReminders(reminders.map((r) => (r.id === editingId ? updated : r)));
        pushToast({ kind: "success", title: "Reminder updated" });
      } else {
        const created = await api.createReminder(payload);
        setReminders([created, ...reminders]);
        pushToast({ kind: "success", title: "Study reminder created" });
      }
      resetForm();
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to save reminder",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (rem: Reminder) => {
    setBusyId(rem.id);
    try {
      const updated = await api.updateReminder(rem.id, { enabled: !rem.enabled });
      setReminders(reminders.map((r) => (r.id === rem.id ? updated : r)));
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not toggle reminder",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSnooze = async (rem: Reminder, minutes: number) => {
    setBusyId(rem.id);
    try {
      const updated = await api.snoozeReminder(rem.id, minutes);
      setReminders(reminders.map((r) => (r.id === rem.id ? updated : r)));
      pushToast({
        kind: "info",
        title: `Snoozed "${rem.title}" for ${minutes >= 60 ? `${minutes / 60}h` : `${minutes}m`}`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Snooze failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (rem: Reminder) => {
    setBusyId(rem.id);
    try {
      const updated = await api.dismissReminder(rem.id);
      setReminders(reminders.map((r) => (r.id === rem.id ? updated : r)));
      pushToast({ kind: "success", title: `Dismissed "${rem.title}"` });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Dismiss failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleTest = async (rem: Reminder) => {
    setBusyId(rem.id);
    try {
      await api.testReminder(rem.id);
      pushToast({
        kind: "success",
        title: "Test notification dispatched",
        description: "Broadcast over WS /ws/events to desktop Notification Center.",
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Test notification failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (rem: Reminder) => {
    setBusyId(rem.id);
    try {
      await api.deleteReminder(rem.id);
      setReminders(reminders.filter((r) => r.id !== rem.id));
      if (editingId === rem.id) resetForm();
      pushToast({ kind: "info", title: "Reminder deleted" });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Delete failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-canvas p-6 lg:p-8">
      <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-7">
        {/* Left: Create / Edit Reminder Form */}
        <section className="lg:col-span-5">
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="rounded-2xl bg-card border border-hairline shadow-sm p-6 space-y-4 sticky top-0"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BellRing className="h-4 w-4 text-accent" />
                <h3 className="font-editorial text-lg font-semibold text-ink">
                  {editingId ? "Edit Reminder" : "New Study Reminder"}
                </h3>
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">Title</label>
              <input
                type="text"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g., Morning Algorithms Drill"
                className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                Notification Message
              </label>
              <textarea
                rows={2}
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
                className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent resize-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                Deep-Link Topic (optional)
              </label>
              <select
                value={form.topic_id}
                onChange={(e) => setForm({ ...form, topic_id: e.target.value })}
                className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink focus:outline-none focus:border-accent"
              >
                <option value="">General (no specific topic)</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1.5">
                Schedule Type
              </label>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                {SCHEDULE_TYPE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setForm({ ...form, schedule_type: opt.id })}
                    className={`px-2 py-1.5 rounded-xl text-[11px] font-medium border transition-colors ${
                      form.schedule_type === opt.id
                        ? "bg-accent/10 text-accent border-accent/40 font-semibold"
                        : "bg-canvas text-ink-muted border-hairline hover:text-ink hover:bg-elevated"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Conditional Schedule Config */}
            {form.schedule_type === "once" && (
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  Date & Time
                </label>
                <input
                  type="datetime-local"
                  value={form.once_datetime}
                  onChange={(e) => setForm({ ...form, once_datetime: e.target.value })}
                  className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink focus:outline-none focus:border-accent"
                />
              </div>
            )}

            {(form.schedule_type === "daily" || form.schedule_type === "weekly") && (
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  Time of Day (HH:MM)
                </label>
                <input
                  type="time"
                  value={form.time_of_day}
                  onChange={(e) => setForm({ ...form, time_of_day: e.target.value })}
                  className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink focus:outline-none focus:border-accent"
                />
              </div>
            )}

            {form.schedule_type === "weekly" && (
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1.5">
                  Days of Week (Sun = 0 … Sat = 6)
                </label>
                <div className="grid grid-cols-7 gap-1">
                  {WEEKDAY_LABELS.map((label, idx) => {
                    const active = form.days_of_week.includes(idx);
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => toggleWeekday(idx)}
                        className={`py-1.5 rounded-xl text-[11px] font-semibold border transition-colors ${
                          active
                            ? "bg-accent text-accent-fg border-accent shadow-sm"
                            : "bg-canvas text-ink-muted border-hairline hover:text-ink hover:bg-elevated"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {form.schedule_type === "inactivity" && (
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  Nudge after inactivity (hours)
                </label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={form.inactivity_hours}
                  onChange={(e) =>
                    setForm({ ...form, inactivity_hours: Math.max(1, Number(e.target.value)) })
                  }
                  className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink focus:outline-none focus:border-accent"
                />
              </div>
            )}

            {form.schedule_type === "review_due" && (
              <div className="rounded-xl bg-accent/10 border border-accent/25 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-ink-muted leading-relaxed">
                <Brain className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                <span>
                  Fires a native macOS Menu Bar notification whenever spaced-repetition recall
                  cards are due
                </span>
              </div>
            )}

            <button
              type="submit"
              disabled={saving || !form.title.trim()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-50 transition-colors"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : editingId ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              {editingId ? "Update Reminder" : "Create Reminder"}
            </button>
          </form>
        </section>

        {/* Right: Active Reminders List */}
        <section className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-editorial text-xl font-semibold text-ink tracking-tight">
              Scheduled Study Nudges ({reminders.length})
            </h3>
          </div>

          {reminders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-hairline bg-card p-10 text-center shadow-sm">
              <Bell className="h-8 w-8 text-ink-faint mx-auto mb-3" />
              <p className="font-editorial text-base font-semibold text-ink">
                No reminders configured
              </p>
              <p className="mt-1 text-xs text-ink-muted leading-relaxed">
                Create a daily, weekly, or inactivity nudge to trigger native macOS Notification
                Center deep-links.
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {reminders.map((rem) => {
                const isBusy = busyId === rem.id;
                const topicName = rem.topic_id ? topicTitleMap.get(rem.topic_id) : null;
                let scheduleDesc = "";
                if (rem.schedule_type === "daily") {
                  scheduleDesc = `Daily at ${rem.time_of_day || "09:00"}`;
                } else if (rem.schedule_type === "weekly") {
                  scheduleDesc = `Weekly (${formatWeekdays(rem.days_of_week)}) at ${
                    rem.time_of_day || "09:00"
                  }`;
                } else if (rem.schedule_type === "inactivity") {
                  scheduleDesc = `After ${rem.inactivity_hours ?? 48}h of inactivity`;
                } else if (rem.schedule_type === "review_due") {
                  scheduleDesc = "Whenever recall cards are due";
                } else {
                  scheduleDesc = `Once (${formatDateTime(rem.next_run_at)})`;
                }

                return (
                  <div
                    key={rem.id}
                    className={`rounded-2xl border p-5 space-y-3.5 shadow-sm transition-opacity ${
                      rem.enabled
                        ? "bg-card border-hairline"
                        : "bg-card/60 border-hairline opacity-70"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-editorial text-base font-semibold text-ink">
                            {rem.title}
                          </h4>
                          {topicName && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-accent/10 text-accent border border-accent/25">
                              {topicName}
                            </span>
                          )}
                          {rem.snoozed_until && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-600/25 dark:border-amber-400/30">
                              Snoozed until {formatDateTime(rem.snoozed_until)}
                            </span>
                          )}
                        </div>
                        {rem.message && (
                          <p className="text-xs text-ink-muted leading-relaxed">
                            {rem.message}
                          </p>
                        )}
                        <div className="flex items-center gap-3 text-[11px] text-ink-faint pt-0.5 flex-wrap">
                          <span className="inline-flex items-center gap-1 text-ink-muted font-medium">
                            <Clock className="h-3 w-3 text-accent" />
                            {scheduleDesc}
                          </span>
                          {rem.next_run_at && (
                            <span>Next: {formatRelativeTime(rem.next_run_at)}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleEnabled(rem)}
                          className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border transition-colors ${
                            rem.enabled
                              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30"
                              : "bg-elevated text-ink-faint border-hairline"
                          }`}
                        >
                          {rem.enabled ? "Enabled" : "Paused"}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(rem)}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                          title="Edit reminder"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(rem)}
                          className="p-1.5 rounded-lg text-ink-faint hover:text-rose-700 dark:hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                          title="Delete reminder"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Action buttons: Snooze, Dismiss, Test Notification */}
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-hairline flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSnooze(rem, 15)}
                          className="px-2.5 py-1 rounded-xl text-[11px] font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                        >
                          Snooze 15m
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSnooze(rem, 60)}
                          className="px-2.5 py-1 rounded-xl text-[11px] font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                        >
                          Snooze 1h
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDismiss(rem)}
                          className="px-2.5 py-1 rounded-xl text-[11px] font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                        >
                          Dismiss
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleTest(rem)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-medium bg-accent/10 hover:bg-accent/15 text-accent border border-accent/30 transition-colors"
                      >
                        <Send className="h-3 w-3" />
                        Send Test Notification
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
