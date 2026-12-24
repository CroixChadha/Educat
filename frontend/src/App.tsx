import React, { useEffect } from "react";
import { RefreshCw, WifiOff } from "./components/icons";
import { buildWsUrl } from "./api/client";
import { ConceptCheckModal } from "./components/ConceptCheckModal";
import { NewTopicModal } from "./components/NewTopicModal";
import { ScreenBar } from "./components/ScreenBar";
import { SideMenu } from "./components/SideMenu";
import { ThemeCustomizerModal } from "./components/ThemeCustomizerModal";
import { ToastHost } from "./components/ToastHost";
import { Setup } from "./onboarding/Setup";
import { useOnboarding } from "./onboarding/store";
import { Tips } from "./onboarding/Tips";
import { Tour } from "./onboarding/Tour";
import { useAppStore } from "./stores/useAppStore";
import type { GlobalWsEvent } from "./types/api";
import { HomeView } from "./views/HomeView";
import { NotesView } from "./views/NotesView";
import { RecallView } from "./views/RecallView";
import { RemindersView } from "./views/RemindersView";
import { ReviewArenaView } from "./views/ReviewArenaView";
import { RoadmapView } from "./views/RoadmapView";
import { SettingsView } from "./views/SettingsView";
import { StudyWorkspace } from "./views/StudyWorkspace";
import { TopicsView } from "./views/TopicsView";

export const App: React.FC = () => {
  const {
    activeView,
    backendConnected,
    bootstrapped,
    bootstrap,
    selectTopic,
    setActiveView,
    refreshReminders,
    refreshRecallStats,
    applyMasteryEvent,
    setBackendConnected,
    pushToast,
  } = useAppStore();

  // Initial bootstrap
  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Once it's known whether there are topics, first-time users get setup
  const { begin, phase } = useOnboarding();
  const loaded = bootstrapped && backendConnected;
  useEffect(() => {
    if (loaded) begin();
  }, [loaded, begin]);

  // Electron Notification Center deep-link listener
  useEffect(() => {
    const desktop = window.learningDesktop;
    if (!desktop?.onNavigateToTopic) return;
    const unsubscribe = desktop.onNavigateToTopic((topicId) => {
      if (!topicId) return;
      void selectTopic(topicId, { keepView: true }).then(() => {
        setActiveView("study");
      });
    });
    return () => {
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [selectTopic, setActiveView]);

  // Clicking a "recall cards are due" notification opens Daily Recall
  useEffect(
    () =>
      window.learningDesktop?.onNavigateToView?.((view) => {
        if (view === "recall") setActiveView("recall");
      }),
    [setActiveView]
  );

  // Cards come due with time, not with an event, so keep the due count current
  useEffect(() => {
    const timer = window.setInterval(() => void refreshRecallStats(), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [refreshRecallStats]);

  // Global WS /ws/events subscription with auto-reconnect
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(buildWsUrl("/ws/events"));

        ws.onopen = () => {
          setBackendConnected(true);
          // The first load failed because the backend wasn't up yet, so do it now
          const { bootstrapped: tried, backendVersion } = useAppStore.getState();
          if (tried && !backendVersion) void bootstrap();
        };

        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data as string) as GlobalWsEvent;
            if (payload.type === "reminder.due") {
              const rem = payload.reminder;
              void refreshReminders();
              pushToast(
                {
                  kind: "info",
                  title: `Study Reminder: ${rem.title}`,
                  description:
                    rem.message ||
                    "Time to jump back into your learning track.",
                  action:
                    rem.schedule_type === "review_due"
                      ? {
                          label: "Start Recall",
                          onClick: () => {
                            setActiveView("recall");
                          },
                        }
                      : rem.topic_id
                      ? {
                          label: "Open Topic",
                          onClick: () => {
                            if (!rem.topic_id) return;
                            void selectTopic(rem.topic_id, {
                              keepView: true,
                            }).then(() => {
                              setActiveView("study");
                            });
                          },
                        }
                      : undefined,
                },
                9000
              );
            } else if (payload.type === "review.due") {
              void refreshRecallStats();
            } else if (payload.type === "mastery.updated") {
              applyMasteryEvent(
                payload.topic_id,
                payload.concept_id,
                payload.mastery_level,
                payload.mastery_percent
              );
              // The event carries only the level; pick up evidence and freshness too.
              if (useAppStore.getState().activeTopicId === payload.topic_id) {
                void useAppStore.getState().refreshActiveTopic();
              }
            }
          } catch {
            // ignore non-JSON frames
          }
        };

        ws.onclose = () => {
          if (!disposed) {
            reconnectTimer = window.setTimeout(connect, 4000);
          }
        };

        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        if (!disposed) {
          reconnectTimer = window.setTimeout(connect, 4000);
        }
      }
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [
    applyMasteryEvent,
    bootstrap,
    pushToast,
    refreshRecallStats,
    refreshReminders,
    selectTopic,
    setActiveView,
    setBackendConnected,
  ]);

  if (phase === "setup" || phase === "ready") return <Setup />;

  return (
    <div className="h-screen w-screen overflow-hidden bg-canvas text-ink">
      <div id="app-shell" className="h-full flex">
        <SideMenu />

        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {bootstrapped && !backendConnected && (
            <div className="shrink-0 px-6 py-2 bg-alert-soft border-b border-ink/25 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-alert-ink">
                <WifiOff className="h-3.5 w-3.5 text-alert-ink shrink-0" />
                <span>
                  The Educat backend is not reachable at{" "}
                  <code className="font-mono">127.0.0.1:8420</code>. Start the
                  backend to sync topics, labs, and reminders.
                </span>
              </div>
              <button
                type="button"
                onClick={() => void bootstrap()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-1xs font-medium bg-alert-soft hover:bg-alert-soft text-alert-ink border border-ink/25 shrink-0 transition-colors"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            </div>
          )}

          {activeView !== "home" && <ScreenBar />}

          <main
            className="relative z-0 flex-1 min-h-0 overflow-hidden bg-canvas"
          >
            {activeView === "home" && <HomeView />}
            {activeView === "topics" && <TopicsView />}
            {activeView === "roadmap" && <RoadmapView />}
            {activeView === "study" && <StudyWorkspace />}
            {activeView === "review" && <ReviewArenaView />}
            {activeView === "recall" && <RecallView />}
            {activeView === "notes" && <NotesView />}
            {activeView === "reminders" && <RemindersView />}
            {activeView === "settings" && <SettingsView />}
          </main>
        </div>
      </div>

      <NewTopicModal />
      <ConceptCheckModal />
      <ThemeCustomizerModal />
      <Tips />
      <ToastHost />
      {phase === "tour" && <Tour />}
    </div>
  );
};

export default App;
