import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Database,
  Edit3,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  GraduationCap,
  KeyRound,
  Layers,
  Image as ImageIcon,
  Link2,
  Loader2,
  Mic,
  Moon,
  Network,
  Palette,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Sliders,
  Sparkles,
  Square,
  Sun,
  Terminal,
  Trash2,
  Volume2,
  Wifi,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import {
  FONT_PRESETS,
  THEME_PRESETS,
  useThemeStore,
} from "../stores/useThemeStore";
import type {
  AppSettingsResponse,
  ModelEndpoint,
  ModelEndpointCreate,
  ModelEndpointProviderType,
  ModelEndpointTestResponse,
  ModelEndpointUpdate,
  ModelRoutingSettings,
  SSHTunnel,
  SSHTunnelCreate,
  SSHTunnelUpdate,
  VoiceSettings,
  VoiceStatus,
} from "../types/api";
import { providerName } from "../utils/format";

type SettingsTab = "models" | "appearance" | "voice" | "general";

interface EndpointFormState {
  name: string;
  provider_type: ModelEndpointProviderType;
  base_url: string;
  api_key: string;
  clear_api_key: boolean;
  model_id: string;
  tunnel_id: string;
  temperature: number;
  max_tokens: number;
  enabled: boolean;
  /** Phase 3 (1.1): model accepts images in chat. */
  supports_vision: boolean;
  /** Phase 3 (1.3): past messages sent per turn. */
  history_depth: number;
}

interface TunnelFormState {
  name: string;
  ssh_host: string;
  ssh_port: number;
  ssh_user: string;
  identity_file: string;
  proxy_jump: string;
  remote_host: string;
  remote_port: number;
  local_port: number;
  auto_connect: boolean;
}

interface EndpointQuickTemplate {
  id: string;
  label: string;
  badge: string;
  name: string;
  provider_type: ModelEndpointProviderType;
  base_url: string;
  model_id: string;
  temperature: number;
  max_tokens: number;
}

const PROVIDER_TYPE_OPTIONS: Array<{
  value: ModelEndpointProviderType;
  label: string;
}> = [
  { value: "vllm", label: "vLLM" },
  { value: "ollama", label: "Ollama" },
  { value: "docker", label: "Docker" },
  { value: "llamacpp", label: "llama.cpp" },
  { value: "openai_compat", label: "OpenAI-Compat" },
];

const PROVIDER_TYPE_LABELS: Record<ModelEndpointProviderType, string> = {
  vllm: "vLLM",
  ollama: "Ollama",
  docker: "Docker",
  llamacpp: "llama.cpp",
  openai_compat: "OpenAI-Compat",
};

const ENDPOINT_TEMPLATES: EndpointQuickTemplate[] = [
  {
    id: "spark-vllm",
    label: "DGX Spark vLLM",
    badge: ":8000/v1",
    name: "DGX Spark — vLLM",
    provider_type: "vllm",
    base_url: "http://127.0.0.1:8000/v1",
    model_id: "",
    temperature: 0.3,
    max_tokens: 4096,
  },
  {
    id: "local-ollama",
    label: "Local Ollama",
    badge: ":11434/v1",
    name: "Local Ollama",
    provider_type: "ollama",
    base_url: "http://127.0.0.1:11434/v1",
    model_id: "qwen2.5-coder:14b",
    temperature: 0.3,
    max_tokens: 4096,
  },
  {
    id: "docker-compat",
    label: "Docker OpenAI-Compat",
    badge: ":8080/v1",
    name: "Docker Model Container",
    provider_type: "docker",
    base_url: "http://127.0.0.1:8080/v1",
    model_id: "",
    temperature: 0.3,
    max_tokens: 4096,
  },
  {
    id: "remote-tailscale",
    label: "Remote Tailscale / HTTPS",
    badge: "HTTPS",
    name: "Remote Spark (Tailscale)",
    provider_type: "openai_compat",
    base_url: "https://spark.tailnet.ts.net/v1",
    model_id: "",
    temperature: 0.3,
    max_tokens: 4096,
  },
];

const DEFAULT_ROUTING: ModelRoutingSettings = {
  default_provider: "mock",
  roadmap_provider: null,
  tutor_provider: null,
  review_provider: null,
  voice_provider: null,
  lab_provider: null,
};

const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  stt_engine: "browser",
  tts_engine: "browser",
  tts_voice: "Samantha",
  vad_enabled: false,
  auto_speak: true,
  speech_rate: 1.0,
};

function createEmptyEndpointForm(): EndpointFormState {
  return {
    name: "",
    provider_type: "vllm",
    base_url: "http://127.0.0.1:8000/v1",
    api_key: "",
    clear_api_key: false,
    model_id: "",
    tunnel_id: "",
    temperature: 0.3,
    max_tokens: 4096,
    enabled: true,
    supports_vision: false,
    history_depth: 6,
  };
}

function createEmptyTunnelForm(existingTunnels: SSHTunnel[]): TunnelFormState {
  const usedPorts = new Set(existingTunnels.map((t) => t.local_port));
  let nextPort = 18001;
  while (usedPorts.has(nextPort) && nextPort < 18999) {
    nextPort += 1;
  }
  return {
    name: "",
    ssh_host: "",
    ssh_port: 22,
    ssh_user: "",
    identity_file: "~/.ssh/id_ed25519",
    proxy_jump: "",
    remote_host: "127.0.0.1",
    remote_port: 8000,
    local_port: nextPort,
    auto_connect: false,
  };
}

function getParentDirectory(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash <= 0) return filePath;
  return filePath.slice(0, lastSlash);
}

export const SettingsView: React.FC = () => {
  const {
    backendConnected,
    backendVersion,
    providers,
    selectedProvider,
    completedTutorialStages,
    setSelectedProvider,
    refreshProviders,
    openTutorial,
    resetTutorialProgress,
    pushToast,
  } = useAppStore();

  const {
    mode,
    presetId,
    colors,
    fontPreset,
    customHeadingFont,
    customUiFont,
    setMode,
    applyPreset,
    resetTheme,
    setCustomizerOpen,
  } = useThemeStore();

  const [activeTab, setActiveTab] = useState<SettingsTab>("models");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Backend data
  const [appSettings, setAppSettings] = useState<AppSettingsResponse | null>(null);
  const [endpoints, setEndpoints] = useState<ModelEndpoint[]>([]);
  const [tunnels, setTunnels] = useState<SSHTunnel[]>([]);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);

  // Model Endpoint Form & Testing State
  const endpointFormRef = useRef<HTMLDivElement>(null);
  const [endpointFormOpen, setEndpointFormOpen] = useState(false);
  const [editingEndpointId, setEditingEndpointId] = useState<string | null>(null);
  const [endpointForm, setEndpointForm] = useState<EndpointFormState>(createEmptyEndpointForm);
  const [showApiKey, setShowApiKey] = useState(false);
  const [savingEndpoint, setSavingEndpoint] = useState(false);
  const [testingAdhoc, setTestingAdhoc] = useState(false);
  const [adhocTestResult, setAdhocTestResult] = useState<ModelEndpointTestResponse | null>(null);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [endpointTestResults, setEndpointTestResults] = useState<
    Record<string, ModelEndpointTestResponse>
  >({});
  const [testingEndpointId, setTestingEndpointId] = useState<string | null>(null);
  const [togglingEndpointId, setTogglingEndpointId] = useState<string | null>(null);
  const [confirmDeleteEndpointId, setConfirmDeleteEndpointId] = useState<string | null>(null);

  // SSH Tunnel Form & Lifecycle State
  const tunnelFormRef = useRef<HTMLDivElement>(null);
  const [tunnelFormOpen, setTunnelFormOpen] = useState(false);
  const [editingTunnelId, setEditingTunnelId] = useState<string | null>(null);
  const [tunnelForm, setTunnelForm] = useState<TunnelFormState>(() =>
    createEmptyTunnelForm([])
  );
  const [savingTunnel, setSavingTunnel] = useState(false);
  const [busyTunnelId, setBusyTunnelId] = useState<string | null>(null);
  const [confirmDeleteTunnelId, setConfirmDeleteTunnelId] = useState<string | null>(null);

  // Routing state
  const [routingDraft, setRoutingDraft] = useState<ModelRoutingSettings>(DEFAULT_ROUTING);
  const [savingRouting, setSavingRouting] = useState(false);
  const [routingSavedNotice, setRoutingSavedNotice] = useState(false);

  // Voice Settings draft
  const [voiceDraft, setVoiceDraft] = useState<VoiceSettings>(DEFAULT_VOICE_SETTINGS);
  const [savingVoice, setSavingVoice] = useState(false);

  // Appearance preset filter
  const [appearancePresetFilter, setAppearancePresetFilter] = useState<
    "current" | "all"
  >("current");

  // Copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const editingEndpoint = useMemo(
    () => endpoints.find((ep) => ep.id === editingEndpointId) ?? null,
    [endpoints, editingEndpointId]
  );

  const tunnelById = useMemo(
    () => new Map(tunnels.map((t) => [t.id, t])),
    [tunnels]
  );

  const loadAllSettings = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const [settingsRes, endpointsRes, tunnelsRes, voiceRes] =
          await Promise.allSettled([
            api.getSettings(),
            api.listModelEndpoints(),
            api.listSSHTunnels(),
            api.getVoiceStatus(),
          ]);

        if (settingsRes.status === "fulfilled") {
          setAppSettings(settingsRes.value);
          setRoutingDraft(settingsRes.value.routing ?? DEFAULT_ROUTING);
        }
        if (endpointsRes.status === "fulfilled") {
          setEndpoints(endpointsRes.value);
        }
        if (tunnelsRes.status === "fulfilled") {
          setTunnels(tunnelsRes.value);
        }
        if (voiceRes.status === "fulfilled") {
          setVoiceStatus(voiceRes.value);
          setVoiceDraft(voiceRes.value.settings);
        }
        await refreshProviders();
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [refreshProviders]
  );

  useEffect(() => {
    void loadAllSettings(false);
  }, [loadAllSettings]);

  const copyToClipboard = useCallback(
    async (key: string, value: string, label: string) => {
      try {
        await navigator.clipboard.writeText(value);
        setCopiedKey(key);
        window.setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? null : prev));
        }, 1800);
        pushToast({ kind: "info", title: `Copied ${label}` }, 2500);
      } catch {
        pushToast({
          kind: "error",
          title: "Could not copy to clipboard",
        });
      }
    },
    [pushToast]
  );

  // Softly sync current theme store state into SQLite backend settings
  const softSyncTheme = useCallback(() => {
    const t = useThemeStore.getState();
    const themePayload: Record<string, unknown> = {
      mode: t.mode,
      presetId: t.presetId,
      colors: { ...t.colors },
      fontPreset: t.fontPreset,
      customHeadingFont: t.customHeadingFont,
      customUiFont: t.customUiFont,
    };
    void api.updateSettings({ theme: themePayload }).catch(() => {
      // Soft sync: ignore if backend is offline
    });
  }, []);

  // =========================================================================
  // Model Endpoint Handlers
  // =========================================================================

  const openNewEndpointForm = (template?: EndpointQuickTemplate) => {
    setEditingEndpointId(null);
    setAdhocTestResult(null);
    setDiscoveredModels([]);
    setShowApiKey(false);
    if (template) {
      setEndpointForm({
        name: template.name,
        provider_type: template.provider_type,
        base_url: template.base_url,
        api_key: "",
        clear_api_key: false,
        model_id: template.model_id,
        tunnel_id: "",
        temperature: template.temperature,
        max_tokens: template.max_tokens,
        enabled: true,
        supports_vision: false,
        history_depth: 6,
      });
    } else {
      setEndpointForm(createEmptyEndpointForm());
    }
    setEndpointFormOpen(true);
    window.setTimeout(() => {
      endpointFormRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }, 50);
  };

  const applyTemplateToForm = (template: EndpointQuickTemplate) => {
    setAdhocTestResult(null);
    setEndpointForm((prev) => ({
      ...prev,
      name: prev.name.trim() ? prev.name : template.name,
      provider_type: template.provider_type,
      base_url: template.base_url,
      model_id: template.model_id || prev.model_id,
      tunnel_id: "",
      temperature: template.temperature,
      max_tokens: template.max_tokens,
    }));
  };

  const openEditEndpointForm = (ep: ModelEndpoint) => {
    setEditingEndpointId(ep.id);
    setAdhocTestResult(null);
    setDiscoveredModels([]);
    setShowApiKey(false);
    setEndpointForm({
      name: ep.name,
      provider_type: ep.provider_type,
      base_url: ep.base_url,
      api_key: "",
      clear_api_key: false,
      model_id: ep.model_id,
      tunnel_id: ep.tunnel_id ?? "",
      temperature: ep.temperature,
      max_tokens: ep.max_tokens,
      enabled: ep.enabled,
      supports_vision: ep.supports_vision ?? false,
      history_depth: ep.history_depth ?? 6,
    });
    setEndpointFormOpen(true);
    window.setTimeout(() => {
      endpointFormRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }, 50);
  };

  const openEndpointFormFromTunnel = (tunnel: SSHTunnel) => {
    setEditingEndpointId(null);
    setAdhocTestResult(null);
    setDiscoveredModels([]);
    setShowApiKey(false);
    setEndpointForm({
      name: `${tunnel.name} — Model`,
      provider_type: "vllm",
      base_url: tunnel.local_url,
      api_key: "",
      clear_api_key: false,
      model_id: "",
      tunnel_id: tunnel.id,
      temperature: 0.3,
      max_tokens: 4096,
      enabled: true,
      supports_vision: false,
      history_depth: 6,
    });
    setEndpointFormOpen(true);
    window.setTimeout(() => {
      endpointFormRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 60);
  };

  const handleTunnelLinkChange = (tunnelId: string) => {
    const matched = tunnelById.get(tunnelId);
    setEndpointForm((prev) => ({
      ...prev,
      tunnel_id: tunnelId,
      base_url: matched ? matched.local_url : prev.base_url,
    }));
  };

  const handleTestFormEndpoint = async () => {
    const baseUrl = endpointForm.base_url.trim();
    if (!baseUrl || testingAdhoc) return;
    setTestingAdhoc(true);
    setAdhocTestResult(null);
    try {
      let res: ModelEndpointTestResponse;
      const canUseSavedKey =
        Boolean(editingEndpointId) &&
        Boolean(editingEndpoint?.has_api_key) &&
        !endpointForm.api_key.trim() &&
        !endpointForm.clear_api_key &&
        editingEndpoint?.base_url === baseUrl;

      if (canUseSavedKey && editingEndpointId) {
        res = await api.testSavedEndpoint(editingEndpointId);
      } else {
        res = await api.testAdhocEndpoint({
          base_url: baseUrl,
          api_key: endpointForm.api_key.trim() || undefined,
          model_id: endpointForm.model_id.trim() || undefined,
        });
      }

      setAdhocTestResult(res);
      if (res.models && res.models.length > 0) {
        setDiscoveredModels(res.models);
        if (!endpointForm.model_id.trim()) {
          setEndpointForm((prev) => ({
            ...prev,
            model_id: res.models[0],
          }));
        }
      }
    } catch (err) {
      setAdhocTestResult({
        ok: false,
        latency_ms: 0,
        models: [],
        error: err instanceof Error ? err.message : "Connection test failed",
      });
    } finally {
      setTestingAdhoc(false);
    }
  };

  const handleSaveEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !endpointForm.name.trim() ||
      !endpointForm.base_url.trim() ||
      !endpointForm.model_id.trim() ||
      savingEndpoint
    ) {
      return;
    }

    setSavingEndpoint(true);
    try {
      if (editingEndpointId) {
        const updatePayload: ModelEndpointUpdate = {
          name: endpointForm.name.trim(),
          base_url: endpointForm.base_url.trim(),
          model_id: endpointForm.model_id.trim(),
          provider_type: endpointForm.provider_type,
          tunnel_id: endpointForm.tunnel_id || null,
          temperature: Number(endpointForm.temperature),
          max_tokens: Number(endpointForm.max_tokens),
          enabled: endpointForm.enabled,
          supports_vision: endpointForm.supports_vision,
          history_depth: Number(endpointForm.history_depth),
        };
        if (endpointForm.clear_api_key) {
          updatePayload.api_key = "";
        } else if (endpointForm.api_key.trim()) {
          updatePayload.api_key = endpointForm.api_key.trim();
        }
        const updated = await api.updateModelEndpoint(
          editingEndpointId,
          updatePayload
        );
        setEndpoints((prev) =>
          prev.map((ep) => (ep.id === updated.id ? updated : ep))
        );
        pushToast({
          kind: "success",
          title: `Updated "${updated.name}"`,
          description: "Updated in the provider picker too.",
        });
      } else {
        const createPayload: ModelEndpointCreate = {
          name: endpointForm.name.trim(),
          base_url: endpointForm.base_url.trim(),
          api_key: endpointForm.api_key.trim() || undefined,
          model_id: endpointForm.model_id.trim(),
          provider_type: endpointForm.provider_type,
          tunnel_id: endpointForm.tunnel_id || null,
          temperature: Number(endpointForm.temperature),
          max_tokens: Number(endpointForm.max_tokens),
          enabled: endpointForm.enabled,
          supports_vision: endpointForm.supports_vision,
          history_depth: Number(endpointForm.history_depth),
        };
        const created = await api.createModelEndpoint(createPayload);
        setEndpoints((prev) => [created, ...prev]);
        pushToast({
          kind: "success",
          title: `Added "${created.name}"`,
          description: `Available immediately in the TopBar Provider Picker.`,
        });
      }

      setEndpointFormOpen(false);
      setEditingEndpointId(null);
      setAdhocTestResult(null);
      await refreshProviders();
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not save model endpoint",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setSavingEndpoint(false);
    }
  };

  const handleTestSavedEndpoint = async (ep: ModelEndpoint) => {
    if (testingEndpointId) return;
    setTestingEndpointId(ep.id);
    try {
      const res = await api.testSavedEndpoint(ep.id);
      setEndpointTestResults((prev) => ({ ...prev, [ep.id]: res }));
      if (res.ok) {
        pushToast({
          kind: "success",
          title: `${ep.name} reachable (${res.latency_ms} ms)`,
          description:
            res.models.length > 0
              ? `${res.models.length} model${res.models.length === 1 ? "" : "s"} advertised at /v1/models.`
              : "Endpoint responded cleanly.",
        });
      } else {
        pushToast({
          kind: "error",
          title: `${ep.name} test failed`,
          description: res.error || "Endpoint could not be reached.",
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Connection test failed";
      setEndpointTestResults((prev) => ({
        ...prev,
        [ep.id]: { ok: false, latency_ms: 0, models: [], error: message },
      }));
      pushToast({
        kind: "error",
        title: `${ep.name} test failed`,
        description: message,
      });
    } finally {
      setTestingEndpointId(null);
    }
  };

  const handleToggleEndpointEnabled = async (ep: ModelEndpoint) => {
    if (togglingEndpointId) return;
    setTogglingEndpointId(ep.id);
    try {
      const updated = await api.updateModelEndpoint(ep.id, {
        enabled: !ep.enabled,
      });
      setEndpoints((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      await refreshProviders();
      pushToast({
        kind: "info",
        title: `${updated.name} ${updated.enabled ? "enabled" : "disabled"}`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not update endpoint",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setTogglingEndpointId(null);
    }
  };

  const handleDeleteEndpoint = async (ep: ModelEndpoint) => {
    setConfirmDeleteEndpointId(null);
    try {
      await api.deleteModelEndpoint(ep.id);
      setEndpoints((prev) => prev.filter((item) => item.id !== ep.id));
      if (editingEndpointId === ep.id) {
        setEndpointFormOpen(false);
        setEditingEndpointId(null);
      }
      await refreshProviders();
      pushToast({ kind: "info", title: `Deleted "${ep.name}"` });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not delete endpoint",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  // =========================================================================
  // SSH Tunnel Handlers
  // =========================================================================

  const openNewTunnelForm = () => {
    setEditingTunnelId(null);
    setTunnelForm(createEmptyTunnelForm(tunnels));
    setTunnelFormOpen(true);
    window.setTimeout(() => {
      tunnelFormRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }, 50);
  };

  const openEditTunnelForm = (tunnel: SSHTunnel) => {
    setEditingTunnelId(tunnel.id);
    setTunnelForm({
      name: tunnel.name,
      ssh_host: tunnel.ssh_host,
      ssh_port: tunnel.ssh_port,
      ssh_user: tunnel.ssh_user ?? "",
      identity_file: tunnel.identity_file ?? "",
      proxy_jump: tunnel.proxy_jump ?? "",
      remote_host: tunnel.remote_host,
      remote_port: tunnel.remote_port,
      local_port: tunnel.local_port,
      auto_connect: tunnel.auto_connect,
    });
    setTunnelFormOpen(true);
    window.setTimeout(() => {
      tunnelFormRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }, 50);
  };

  const handleSaveTunnel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tunnelForm.name.trim() || !tunnelForm.ssh_host.trim() || savingTunnel) {
      return;
    }
    setSavingTunnel(true);
    try {
      if (editingTunnelId) {
        const payload: SSHTunnelUpdate = {
          name: tunnelForm.name.trim(),
          ssh_host: tunnelForm.ssh_host.trim(),
          ssh_port: Number(tunnelForm.ssh_port) || 22,
          ssh_user: tunnelForm.ssh_user.trim(),
          identity_file: tunnelForm.identity_file.trim(),
          proxy_jump: tunnelForm.proxy_jump.trim(),
          remote_host: tunnelForm.remote_host.trim() || "127.0.0.1",
          remote_port: Number(tunnelForm.remote_port) || 8000,
          local_port: Number(tunnelForm.local_port) || 18001,
          auto_connect: tunnelForm.auto_connect,
        };
        const updated = await api.updateSSHTunnel(editingTunnelId, payload);
        setTunnels((prev) =>
          prev.map((t) => (t.id === updated.id ? updated : t))
        );
        pushToast({
          kind: "success",
          title: `Updated SSH tunnel "${updated.name}"`,
        });
      } else {
        const payload: SSHTunnelCreate = {
          name: tunnelForm.name.trim(),
          ssh_host: tunnelForm.ssh_host.trim(),
          ssh_port: Number(tunnelForm.ssh_port) || 22,
          ssh_user: tunnelForm.ssh_user.trim() || undefined,
          identity_file: tunnelForm.identity_file.trim() || undefined,
          proxy_jump: tunnelForm.proxy_jump.trim() || undefined,
          remote_host: tunnelForm.remote_host.trim() || "127.0.0.1",
          remote_port: Number(tunnelForm.remote_port) || 8000,
          local_port: Number(tunnelForm.local_port) || 18001,
          auto_connect: tunnelForm.auto_connect,
        };
        const created = await api.createSSHTunnel(payload);
        setTunnels((prev) => [created, ...prev]);
        pushToast({
          kind: "success",
          title: `Saved SSH tunnel "${created.name}"`,
          description: `Forwards to ${created.local_url}`,
        });
      }
      setTunnelFormOpen(false);
      setEditingTunnelId(null);
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not save SSH tunnel",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setSavingTunnel(false);
    }
  };

  const handleToggleTunnelConnection = async (tunnel: SSHTunnel) => {
    if (busyTunnelId) return;
    setBusyTunnelId(tunnel.id);
    const isActive =
      tunnel.status === "connected" || tunnel.status === "connecting";
    try {
      const updated = isActive
        ? await api.stopSSHTunnel(tunnel.id)
        : await api.startSSHTunnel(tunnel.id);
      setTunnels((prev) =>
        prev.map((t) => (t.id === updated.id ? updated : t))
      );
      await refreshProviders();
      if (updated.status === "connected") {
        pushToast({
          kind: "success",
          title: `Tunnel "${updated.name}" connected`,
          description: `Listening on ${updated.local_url}`,
        });
      } else if (updated.status === "error") {
        pushToast({
          kind: "error",
          title: `Tunnel "${updated.name}" failed`,
          description: updated.last_error || "SSH process exited with an error.",
        });
      } else {
        pushToast({
          kind: "info",
          title: `Tunnel "${updated.name}" disconnected`,
        });
      }
    } catch (err) {
      pushToast({
        kind: "error",
        title: isActive ? "Could not stop tunnel" : "Could not connect tunnel",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setBusyTunnelId(null);
    }
  };

  const handleDeleteTunnel = async (tunnel: SSHTunnel) => {
    setConfirmDeleteTunnelId(null);
    try {
      await api.deleteSSHTunnel(tunnel.id);
      setTunnels((prev) => prev.filter((t) => t.id !== tunnel.id));
      if (editingTunnelId === tunnel.id) {
        setTunnelFormOpen(false);
        setEditingTunnelId(null);
      }
      await refreshProviders();
      pushToast({ kind: "info", title: `Deleted tunnel "${tunnel.name}"` });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not delete tunnel",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  // =========================================================================
  // Task Model Routing Handler
  // =========================================================================

  const handleRoutingChange = async (
    key: keyof ModelRoutingSettings,
    rawValue: string
  ) => {
    const nextValue =
      key === "default_provider" ? rawValue : rawValue ? rawValue : null;
    const nextRouting: ModelRoutingSettings = {
      ...routingDraft,
      [key]: nextValue,
    };
    setRoutingDraft(nextRouting);
    setSavingRouting(true);
    setRoutingSavedNotice(false);
    try {
      const updated = await api.updateSettings({ routing: nextRouting });
      setAppSettings(updated);
      setRoutingDraft(updated.routing);
      if (key === "default_provider" && rawValue) {
        setSelectedProvider(rawValue);
      }
      await refreshProviders();
      setRoutingSavedNotice(true);
      window.setTimeout(() => setRoutingSavedNotice(false), 2000);
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not save model routing",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setSavingRouting(false);
    }
  };

  // =========================================================================
  // Voice Settings Handler
  // =========================================================================

  const voiceDirty = useMemo(() => {
    if (!voiceStatus) return false;
    const s = voiceStatus.settings;
    return (
      s.stt_engine !== voiceDraft.stt_engine ||
      s.tts_engine !== voiceDraft.tts_engine ||
      s.tts_voice !== voiceDraft.tts_voice ||
      s.auto_speak !== voiceDraft.auto_speak ||
      s.vad_enabled !== voiceDraft.vad_enabled ||
      Math.abs(s.speech_rate - voiceDraft.speech_rate) > 0.001
    );
  }, [voiceStatus, voiceDraft]);

  const handleSaveVoiceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingVoice) return;
    setSavingVoice(true);
    try {
      const updated = await api.updateVoiceSettings(voiceDraft);
      setVoiceStatus(updated);
      setVoiceDraft(updated.settings);
      pushToast({
        kind: "success",
        title: "Voice & audio settings saved",
        description: `STT: ${updated.settings.stt_engine} • TTS: ${updated.settings.tts_engine}`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not save voice settings",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setSavingVoice(false);
    }
  };

  // =========================================================================
  // Appearance Derived Values
  // =========================================================================

  const activePreset = useMemo(
    () => THEME_PRESETS.find((p) => p.id === presetId) ?? null,
    [presetId]
  );

  const visiblePresets = useMemo(() => {
    if (appearancePresetFilter === "all") return THEME_PRESETS;
    return THEME_PRESETS.filter((p) => p.mode === mode);
  }, [appearancePresetFilter, mode]);

  const activeFontSummary = useMemo(() => {
    if (fontPreset !== "custom") {
      return FONT_PRESETS[fontPreset]?.name ?? "Editorial Serif";
    }
    const h = customHeadingFont.trim();
    const u = customUiFont.trim();
    if (h && u && h !== u) return `Custom: ${h} / ${u}`;
    if (h || u) return `Custom: ${h || u}`;
    return "Custom Typography";
  }, [fontPreset, customHeadingFont, customUiFont]);

  const connectedTunnelsCount = tunnels.filter(
    (t) => t.status === "connected"
  ).length;
  const enabledEndpointsCount = endpoints.filter((e) => e.enabled).length;

  const isElectron = Boolean(window.learningDesktop?.openPath);

  const TABS: Array<{
    id: SettingsTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }> = [
    {
      id: "models",
      label: "Models & Connections",
      icon: Server,
      badge:
        enabledEndpointsCount > 0 || connectedTunnelsCount > 0
          ? `${enabledEndpointsCount} local`
          : undefined,
    },
    {
      id: "appearance",
      label: "Appearance & Theme",
      icon: Palette,
    },
    {
      id: "voice",
      label: "Voice & Audio",
      icon: Volume2,
    },
    {
      id: "general",
      label: "General & Data",
      icon: Database,
    },
  ];

  const ROUTING_FIELDS: Array<{
    key: keyof ModelRoutingSettings;
    label: string;
    description: string;
    allowDefaultFallback: boolean;
  }> = [
    {
      key: "default_provider",
      label: "Default Provider",
      description: "Fallback model for all new topics and sessions",
      allowDefaultFallback: false,
    },
    {
      key: "roadmap_provider",
      label: "Roadmap Generation",
      description: "Synthesizing prerequisite graphs & concept modules",
      allowDefaultFallback: true,
    },
    {
      key: "tutor_provider",
      label: "Interactive Tutor",
      description: "Explain, Socratic, Feynman & Lab Coach replies",
      allowDefaultFallback: true,
    },
    {
      key: "review_provider",
      label: "Code Review Arena",
      description: "Generating challenges & grading PR reviews",
      allowDefaultFallback: true,
    },
    {
      key: "voice_provider",
      label: "Speaking Mode",
      description: "Low-latency conversational turns in Voice Studio",
      allowDefaultFallback: true,
    },
    {
      key: "lab_provider",
      label: "Lab Writer",
      description: "Writes coding labs, bugs and boss fights; a coding model works best",
      allowDefaultFallback: true,
    },
  ];

  return (
    <div className="h-full flex flex-col overflow-hidden bg-canvas">
      {/* Header & Tab Strip */}
      <div className="shrink-0 border-b border-hairline bg-sidebar/40 px-6 pt-5 pb-0">
        <div className="max-w-5xl mx-auto">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4">
            <div>
              <h1 className="font-editorial text-2xl font-semibold text-ink tracking-tight">
                Settings
              </h1>
              <p className="text-xs text-ink-muted mt-1">
                Configure local GPU endpoints (DGX Spark, Docker, Ollama), SSH
                tunnels, theme, voice pipeline, and workspace data.
              </p>
            </div>

            <button
              type="button"
              onClick={() => void loadAllSettings(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-card hover:bg-elevated border border-hairline text-ink-muted hover:text-ink shadow-sm transition-colors disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-accent" : ""}`}
              />
              Refresh
            </button>
          </div>

          <nav
            className="flex items-center gap-1 overflow-x-auto -mb-px"
            aria-label="Settings sections"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                    active
                      ? "border-accent text-ink"
                      : "border-transparent text-ink-muted hover:text-ink hover:border-hairline"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 ${
                      active ? "text-accent" : "text-ink-faint"
                    }`}
                  />
                  <span>{tab.label}</span>
                  {tab.badge && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-accent/15 text-accent">
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="max-w-5xl mx-auto space-y-6 pb-10">
          {loading ? (
            <div className="flex items-center justify-center gap-2.5 py-20 text-xs text-ink-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              <span>Loading workspace settings…</span>
            </div>
          ) : (
            <>
              {/* ========================================================= */}
              {/* TAB 1: MODELS & CONNECTIONS                               */}
              {/* ========================================================= */}
              {activeTab === "models" && (
                <div className="space-y-8">
                  {/* SECTION A: LOCAL & REMOTE MODEL ENDPOINTS */}
                  <section className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <Server className="h-4 w-4 text-accent" />
                          <h2 className="font-editorial text-lg font-semibold text-ink">
                            Local &amp; Remote Model Endpoints
                          </h2>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-elevated text-ink-muted border border-hairline">
                            {endpoints.length} configured
                          </span>
                        </div>
                        <p className="text-xs text-ink-muted mt-1">
                          Connect DGX Spark vLLM, Ollama, llama.cpp, Docker
                          containers, or remote OpenAI-compatible HTTPS/Tailscale
                          endpoints. Enabled models appear immediately in the
                          TopBar picker.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => openNewEndpointForm()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Model Endpoint
                      </button>
                    </div>

                    {/* Quick-fill templates strip */}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-medium text-ink-faint mr-1">
                        Quick templates:
                      </span>
                      {ENDPOINT_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() =>
                            endpointFormOpen
                              ? applyTemplateToForm(tpl)
                              : openNewEndpointForm(tpl)
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-card hover:bg-elevated border border-hairline text-ink-muted hover:text-ink transition-colors"
                        >
                          <Zap className="h-3 w-3 text-accent" />
                          <span>{tpl.label}</span>
                          <span className="font-mono text-[10px] text-ink-faint">
                            {tpl.badge}
                          </span>
                        </button>
                      ))}
                    </div>

                    {/* Add / Edit Endpoint Form */}
                    {endpointFormOpen && (
                      <div
                        ref={endpointFormRef}
                        className="rounded-2xl bg-card border border-hairline shadow-sm p-5 space-y-4"
                      >
                        <div className="flex items-center justify-between gap-2 pb-3 border-b border-hairline">
                          <div>
                            <h3 className="font-editorial text-base font-semibold text-ink">
                              {editingEndpointId
                                ? "Edit Model Endpoint"
                                : "New Model Endpoint"}
                            </h3>
                            <p className="text-[11px] text-ink-muted">
                              Test reachability and auto-discover served model
                              IDs from <code className="font-mono">/v1/models</code>.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setEndpointFormOpen(false);
                              setEditingEndpointId(null);
                              setAdhocTestResult(null);
                            }}
                            aria-label="Close model endpoint form"
                            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>

                        <form
                          onSubmit={(e) => void handleSaveEndpoint(e)}
                          className="space-y-4"
                        >
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                Friendly Name
                              </span>
                              <input
                                type="text"
                                required
                                value={endpointForm.name}
                                onChange={(e) =>
                                  setEndpointForm((p) => ({
                                    ...p,
                                    name: e.target.value,
                                  }))
                                }
                                placeholder="e.g., DGX Spark #1 — Qwen 2.5 Coder 32B"
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                              />
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                Provider Type
                              </span>
                              <select
                                value={endpointForm.provider_type}
                                onChange={(e) =>
                                  setEndpointForm((p) => ({
                                    ...p,
                                    provider_type: e.target
                                      .value as ModelEndpointProviderType,
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs text-ink focus:outline-none focus:border-accent"
                              >
                                {PROVIDER_TYPE_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink flex items-center gap-1.5">
                                <Link2 className="h-3.5 w-3.5 text-accent" />
                                Linked SSH Tunnel (Optional)
                              </span>
                              <select
                                value={endpointForm.tunnel_id}
                                onChange={(e) =>
                                  handleTunnelLinkChange(e.target.value)
                                }
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs text-ink focus:outline-none focus:border-accent"
                              >
                                <option value="">
                                  None — Direct LAN / Tailscale / HTTPS URL
                                </option>
                                {tunnels.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name} ({t.local_url} — {t.status})
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                Base URL (OpenAI-Compatible)
                              </span>
                              <input
                                type="url"
                                required
                                value={endpointForm.base_url}
                                onChange={(e) =>
                                  setEndpointForm((p) => ({
                                    ...p,
                                    base_url: e.target.value,
                                  }))
                                }
                                placeholder="http://127.0.0.1:8000/v1"
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                              />
                            </label>
                          </div>

                          {/* API Key + Fetch Models & Test Row */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-medium text-ink flex items-center gap-1.5">
                                  <KeyRound className="h-3.5 w-3.5 text-ink-faint" />
                                  API Key / Bearer Token (Optional)
                                </span>
                                {editingEndpoint?.has_api_key && (
                                  <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={endpointForm.clear_api_key}
                                      onChange={(e) =>
                                        setEndpointForm((p) => ({
                                          ...p,
                                          clear_api_key: e.target.checked,
                                          api_key: e.target.checked
                                            ? ""
                                            : p.api_key,
                                        }))
                                      }
                                      className="rounded border-hairline accent-[rgb(var(--lh-accent))]"
                                    />
                                    Clear saved key
                                  </label>
                                )}
                              </div>
                              <div className="relative">
                                <input
                                  type={showApiKey ? "text" : "password"}
                                  disabled={endpointForm.clear_api_key}
                                  value={endpointForm.api_key}
                                  onChange={(e) =>
                                    setEndpointForm((p) => ({
                                      ...p,
                                      api_key: e.target.value,
                                    }))
                                  }
                                  placeholder={
                                    editingEndpoint?.has_api_key
                                      ? `Saved (${editingEndpoint.api_key_preview || "••••"}) — leave blank to keep`
                                      : "Leave blank if local server needs no auth"
                                  }
                                  className="w-full pl-3 pr-9 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent disabled:opacity-50"
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowApiKey((v) => !v)}
                                  aria-label={
                                    showApiKey ? "Hide API key" : "Show API key"
                                  }
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
                                >
                                  {showApiKey ? (
                                    <EyeOff className="h-3.5 w-3.5" />
                                  ) : (
                                    <Eye className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={
                                  testingAdhoc || !endpointForm.base_url.trim()
                                }
                                onClick={() => void handleTestFormEndpoint()}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-elevated hover:bg-elevated/80 border border-hairline text-ink transition-colors disabled:opacity-50"
                              >
                                {testingAdhoc ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                                ) : (
                                  <Activity className="h-3.5 w-3.5 text-accent" />
                                )}
                                Fetch Models &amp; Test Connection
                              </button>

                              {adhocTestResult && adhocTestResult.ok && (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-medium border bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  <span>
                                    Connected •{" "}
                                    <strong className="font-mono">
                                      {adhocTestResult.latency_ms} ms
                                    </strong>
                                    {adhocTestResult.models.length > 0 &&
                                      ` • ${adhocTestResult.models.length} model${
                                        adhocTestResult.models.length === 1
                                          ? ""
                                          : "s"
                                      }`}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>

                          {adhocTestResult && !adhocTestResult.ok && (
                            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-rose-700 dark:text-rose-300">
                              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-semibold">
                                  Connection test failed
                                  {adhocTestResult.latency_ms > 0
                                    ? ` (${adhocTestResult.latency_ms} ms)`
                                    : ""}
                                </p>
                                <p className="font-mono text-[11px] break-words select-text leading-relaxed">
                                  {adhocTestResult.error ||
                                    "Unreachable endpoint (no details returned)."}
                                </p>
                              </div>
                            </div>
                          )}

                          {/* Model ID + Discovered models selector */}
                          <div className="space-y-2">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <label className="block space-y-1.5">
                                <span className="text-xs font-medium text-ink">
                                  Model ID
                                </span>
                                <input
                                  type="text"
                                  required
                                  list="settings-discovered-models"
                                  value={endpointForm.model_id}
                                  onChange={(e) =>
                                    setEndpointForm((p) => ({
                                      ...p,
                                      model_id: e.target.value,
                                    }))
                                  }
                                  placeholder="e.g., Qwen/Qwen2.5-Coder-32B-Instruct"
                                  className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                                />
                                <datalist id="settings-discovered-models">
                                  {discoveredModels.map((model) => (
                                    <option key={model} value={model} />
                                  ))}
                                </datalist>
                              </label>

                              {discoveredModels.length > 0 && (
                                <label className="block space-y-1.5">
                                  <span className="text-xs font-medium text-ink">
                                    Pick from Discovered Models (
                                    {discoveredModels.length})
                                  </span>
                                  <select
                                    value={
                                      discoveredModels.includes(
                                        endpointForm.model_id
                                      )
                                        ? endpointForm.model_id
                                        : ""
                                    }
                                    onChange={(e) => {
                                      if (e.target.value) {
                                        setEndpointForm((p) => ({
                                          ...p,
                                          model_id: e.target.value,
                                        }));
                                      }
                                    }}
                                    className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink focus:outline-none focus:border-accent"
                                  >
                                    <option value="">
                                      Select a served model…
                                    </option>
                                    {discoveredModels.map((model) => (
                                      <option key={model} value={model}>
                                        {model}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                            </div>
                          </div>

                          {/* Temperature, Max Tokens & Enabled */}
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-medium text-ink">
                                  Temperature
                                </span>
                                <span className="text-[11px] font-mono text-ink-muted">
                                  {endpointForm.temperature.toFixed(2)}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={0}
                                max={1.5}
                                step={0.05}
                                value={endpointForm.temperature}
                                onChange={(e) =>
                                  setEndpointForm((p) => ({
                                    ...p,
                                    temperature: parseFloat(e.target.value),
                                  }))
                                }
                                className="w-full accent-[rgb(var(--lh-accent))]"
                              />
                            </div>

                            <label className="block space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-medium text-ink">
                                  Max Tokens
                                </span>
                                <span className="text-[10px] font-mono text-ink-faint">
                                  256 – 32768
                                </span>
                              </div>
                              <input
                                type="number"
                                min={256}
                                max={32768}
                                step={256}
                                value={endpointForm.max_tokens}
                                onChange={(e) =>
                                  setEndpointForm((p) => ({
                                    ...p,
                                    max_tokens:
                                      parseInt(e.target.value, 10) || 4096,
                                  }))
                                }
                                className="w-full px-3 py-1.5 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink focus:outline-none focus:border-accent"
                              />
                            </label>

                            <label className="block space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span
                                  className="text-xs font-medium text-ink"
                                  title="How many past messages the tutor sees each turn. High-context mode sends all of them."
                                >
                                  History Depth
                                </span>
                                <span className="text-[10px] font-mono text-ink-faint">
                                  1 – 200 messages
                                </span>
                              </div>
                              <input
                                type="number"
                                min={1}
                                max={200}
                                step={1}
                                value={endpointForm.history_depth}
                                onChange={(e) =>
                                  setEndpointForm((p) => ({
                                    ...p,
                                    history_depth: Math.min(
                                      200,
                                      Math.max(1, parseInt(e.target.value, 10) || 6)
                                    ),
                                  }))
                                }
                                className="w-full px-3 py-1.5 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink focus:outline-none focus:border-accent"
                              />
                            </label>

                            <div className="flex items-center justify-between rounded-xl bg-canvas border border-hairline px-3.5 py-2">
                              <div>
                                <p className="text-xs font-medium text-ink">
                                  Supports Images
                                </p>
                                <p className="text-[10px] text-ink-faint">
                                  Vision model: can read pasted screenshots
                                </p>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={endpointForm.supports_vision}
                                aria-label="Supports images"
                                onClick={() =>
                                  setEndpointForm((p) => ({
                                    ...p,
                                    supports_vision: !p.supports_vision,
                                  }))
                                }
                                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                                  endpointForm.supports_vision
                                    ? "bg-accent"
                                    : "bg-elevated border border-hairline"
                                }`}
                              >
                                <span
                                  className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                                  style={{
                                    transform: endpointForm.supports_vision
                                      ? "translateX(18px)"
                                      : "translateX(3px)",
                                  }}
                                />
                              </button>
                            </div>

                            <div className="flex items-center justify-between rounded-xl bg-canvas border border-hairline px-3.5 py-2">
                              <div>
                                <p className="text-xs font-medium text-ink">
                                  Enabled
                                </p>
                                <p className="text-[10px] text-ink-faint">
                                  Show in Provider Picker
                                </p>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={endpointForm.enabled}
                                onClick={() =>
                                  setEndpointForm((p) => ({
                                    ...p,
                                    enabled: !p.enabled,
                                  }))
                                }
                                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                                  endpointForm.enabled
                                    ? "bg-accent"
                                    : "bg-elevated border border-hairline"
                                }`}
                              >
                                <span
                                  className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                                  style={{
                                    transform: endpointForm.enabled
                                      ? "translateX(18px)"
                                      : "translateX(3px)",
                                  }}
                                />
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-2 pt-2 border-t border-hairline">
                            <button
                              type="button"
                              onClick={() => {
                                setEndpointFormOpen(false);
                                setEditingEndpointId(null);
                                setAdhocTestResult(null);
                              }}
                              className="px-3.5 py-2 rounded-xl text-xs font-medium text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={savingEndpoint}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors disabled:opacity-50"
                            >
                              {savingEndpoint ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                              {editingEndpointId
                                ? "Save Changes"
                                : "Create Endpoint"}
                            </button>
                          </div>
                        </form>
                      </div>
                    )}

                    {/* Endpoints List */}
                    {endpoints.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-hairline bg-card/60 p-6 text-center space-y-2">
                        <Server className="h-6 w-6 text-ink-faint mx-auto" />
                        <p className="text-xs font-medium text-ink">
                          No local or remote model endpoints configured yet
                        </p>
                        <p className="text-[11px] text-ink-muted max-w-md mx-auto">
                          Add a vLLM server on your DGX Spark, a local Ollama or
                          Docker model container, or a remote HTTPS/Tailscale
                          endpoint using one of the quick templates above.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {endpoints.map((ep) => {
                          const linkedTunnel = ep.tunnel_id
                            ? tunnelById.get(ep.tunnel_id) ?? null
                            : null;
                          const isCurrentProvider =
                            selectedProvider === ep.provider_id;
                          const testRes = endpointTestResults[ep.id];
                          const isTesting = testingEndpointId === ep.id;
                          const isToggling = togglingEndpointId === ep.id;
                          const isConfirmingDelete =
                            confirmDeleteEndpointId === ep.id;

                          const statusDotClass = !ep.enabled
                            ? "bg-ink-faint/40"
                            : linkedTunnel && linkedTunnel.status !== "connected"
                            ? "bg-amber-500"
                            : "bg-emerald-500";

                          return (
                            <div
                              key={ep.id}
                              className={`rounded-2xl bg-card border p-4 transition-all ${
                                isCurrentProvider
                                  ? "border-accent/45 shadow-sm"
                                  : "border-hairline"
                              } ${!ep.enabled ? "opacity-75" : ""}`}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0 flex-1 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span
                                      className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass}`}
                                    />
                                    <h3 className="text-sm font-semibold text-ink truncate">
                                      {ep.name}
                                    </h3>
                                    <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-elevated text-ink-muted border border-hairline">
                                      {PROVIDER_TYPE_LABELS[ep.provider_type] ??
                                        ep.provider_type}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-md text-[10px] font-mono text-ink-faint bg-canvas border border-hairline">
                                      {ep.provider_id}
                                    </span>
                                    {isCurrentProvider && (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/15 text-accent border border-accent/25">
                                        Active Provider
                                      </span>
                                    )}
                                    {!ep.enabled && (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-elevated text-ink-faint">
                                        Disabled
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-muted pl-4">
                                    <span className="inline-flex items-center gap-1 font-mono text-ink">
                                      <Cpu className="h-3 w-3 text-ink-faint" />
                                      {ep.model_id}
                                    </span>
                                    <span className="inline-flex items-center gap-1 font-mono text-ink-muted truncate max-w-md">
                                      <Globe className="h-3 w-3 text-ink-faint shrink-0" />
                                      {ep.base_url}
                                    </span>
                                    {linkedTunnel && (
                                      <span
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                                          linkedTunnel.status === "connected"
                                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20"
                                            : "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20"
                                        }`}
                                      >
                                        <Link2 className="h-2.5 w-2.5" />
                                        Tunnel: {linkedTunnel.name} (
                                        {linkedTunnel.status})
                                      </span>
                                    )}
                                    {ep.has_api_key && (
                                      <span className="inline-flex items-center gap-1 text-[10px] text-ink-faint">
                                        <KeyRound className="h-2.5 w-2.5" />
                                        Key set
                                      </span>
                                    )}
                                    <span className="text-[10px] text-ink-faint font-mono">
                                      temp {ep.temperature.toFixed(2)} •{" "}
                                      {ep.max_tokens} tok • history{" "}
                                      {ep.history_depth ?? 6}
                                    </span>
                                    {ep.supports_vision && (
                                      <span className="inline-flex items-center gap-1 text-[10px] text-accent">
                                        <ImageIcon className="h-2.5 w-2.5" />
                                        Images
                                      </span>
                                    )}
                                  </div>

                                  {testRes && (
                                    <div className="pl-4 pt-1">
                                      {testRes.ok ? (
                                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[11px] font-medium border bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20">
                                          <CheckCircle2 className="h-3 w-3" />
                                          <span>
                                            {testRes.latency_ms} ms
                                            {testRes.models.length > 0
                                              ? ` • ${testRes.models.length} models`
                                              : ""}
                                          </span>
                                        </span>
                                      ) : (
                                        <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 flex items-start gap-2 text-[11px] text-rose-700 dark:text-rose-300">
                                          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                                          <div className="min-w-0 space-y-0.5">
                                            <p className="font-semibold">
                                              Test failed
                                              {testRes.latency_ms > 0
                                                ? ` after ${testRes.latency_ms} ms`
                                                : ""}
                                            </p>
                                            <p className="font-mono text-[11px] break-words select-text leading-relaxed">
                                              {testRes.error ||
                                                "Endpoint could not be reached."}
                                            </p>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {/* Actions */}
                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isTesting}
                                    onClick={() =>
                                      void handleTestSavedEndpoint(ep)
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-canvas hover:bg-elevated border border-hairline text-ink-muted hover:text-ink transition-colors disabled:opacity-50"
                                  >
                                    {isTesting ? (
                                      <Loader2 className="h-3 w-3 animate-spin text-accent" />
                                    ) : (
                                      <Activity className="h-3 w-3 text-accent" />
                                    )}
                                    Test
                                  </button>

                                  <button
                                    type="button"
                                    disabled={!ep.enabled || isCurrentProvider}
                                    onClick={() => {
                                      setSelectedProvider(ep.provider_id);
                                      pushToast({
                                        kind: "success",
                                        title: `Switched provider to ${ep.name}`,
                                        description:
                                          "Next tutor turn will hand off context automatically.",
                                      });
                                    }}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                                      isCurrentProvider
                                        ? "bg-accent/15 text-accent border-accent/30 cursor-default"
                                        : "bg-accent text-accent-fg border-accent hover:bg-accent/90 disabled:opacity-40"
                                    }`}
                                  >
                                    {isCurrentProvider ? (
                                      <>
                                        <Check className="h-3 w-3" />
                                        In Use
                                      </>
                                    ) : (
                                      <>
                                        <Play className="h-3 w-3" />
                                        Use Now
                                      </>
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    disabled={isToggling}
                                    onClick={() =>
                                      void handleToggleEndpointEnabled(ep)
                                    }
                                    title={
                                      ep.enabled
                                        ? "Disable endpoint"
                                        : "Enable endpoint"
                                    }
                                    className="p-1.5 rounded-lg bg-canvas hover:bg-elevated border border-hairline text-ink-muted hover:text-ink transition-colors disabled:opacity-50"
                                  >
                                    {isToggling ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <Power
                                        className={`h-3.5 w-3.5 ${
                                          ep.enabled
                                            ? "text-emerald-500"
                                            : "text-ink-faint"
                                        }`}
                                      />
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => openEditEndpointForm(ep)}
                                    title="Edit endpoint"
                                    className="p-1.5 rounded-lg bg-canvas hover:bg-elevated border border-hairline text-ink-muted hover:text-ink transition-colors"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>

                                  {isConfirmingDelete ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleDeleteEndpoint(ep)
                                      }
                                      className="px-2 py-1 rounded-lg text-[11px] font-medium bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35 hover:bg-rose-500/25 transition-colors"
                                    >
                                      Delete?
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmDeleteEndpointId(ep.id)
                                      }
                                      title="Delete endpoint"
                                      className="p-1.5 rounded-lg bg-canvas hover:bg-rose-500/10 border border-hairline text-ink-muted hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <div className="border-t border-hairline" />

                  {/* SECTION B: REMOTE SSH TUNNEL MANAGER */}
                  <section className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <Network className="h-4 w-4 text-accent" />
                          <h2 className="font-editorial text-lg font-semibold text-ink">
                            Remote SSH Tunnel Manager
                          </h2>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-elevated text-ink-muted border border-hairline">
                            {connectedTunnelsCount}/{tunnels.length} connected
                          </span>
                        </div>
                        <p className="text-xs text-ink-muted mt-1">
                          Forward ports from DGX Spark boxes or remote GPU
                          servers to <code className="font-mono">127.0.0.1</code>{" "}
                          over encrypted SSH tunnels.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={openNewTunnelForm}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-card hover:bg-elevated border border-hairline text-ink shadow-sm transition-colors"
                      >
                        <Plus className="h-3.5 w-3.5 text-accent" />
                        Add SSH Tunnel
                      </button>
                    </div>

                    {/* Concise Connectivity Tip */}
                    <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-sidebar border border-hairline">
                      <Terminal className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                      <p className="text-[11px] text-ink-muted leading-relaxed">
                        <strong className="font-medium text-ink">
                          Flexible remote access:
                        </strong>{" "}
                        Supports direct SSH over LAN/VPN,{" "}
                        <code className="font-mono text-ink">~/.ssh/config</code>{" "}
                        host aliases (leave Username &amp; Key blank to inherit
                        config),{" "}
                        <code className="font-mono text-ink">ProxyJump</code>{" "}
                        bastion hops, or direct off-network Tailscale / HTTPS
                        URLs in Model Endpoints above without a tunnel.
                      </p>
                    </div>

                    {/* Add / Edit SSH Tunnel Form */}
                    {tunnelFormOpen && (
                      <div
                        ref={tunnelFormRef}
                        className="rounded-2xl bg-card border border-hairline shadow-sm p-5 space-y-4"
                      >
                        <div className="flex items-center justify-between gap-2 pb-3 border-b border-hairline">
                          <div>
                            <h3 className="font-editorial text-base font-semibold text-ink">
                              {editingTunnelId
                                ? "Edit SSH Tunnel Profile"
                                : "New SSH Tunnel Profile"}
                            </h3>
                            <p className="text-[11px] text-ink-muted">
                              Forwards{" "}
                              <code className="font-mono text-ink">
                                http://127.0.0.1:{tunnelForm.local_port || 18001}
                                /v1
                              </code>{" "}
                              →{" "}
                              <code className="font-mono text-ink">
                                {tunnelForm.remote_host || "127.0.0.1"}:
                                {tunnelForm.remote_port || 8000}
                              </code>
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setTunnelFormOpen(false);
                              setEditingTunnelId(null);
                            }}
                            aria-label="Close SSH tunnel form"
                            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>

                        <form
                          onSubmit={(e) => void handleSaveTunnel(e)}
                          className="space-y-4"
                        >
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                Profile Name
                              </span>
                              <input
                                type="text"
                                required
                                value={tunnelForm.name}
                                onChange={(e) =>
                                  setTunnelForm((p) => ({
                                    ...p,
                                    name: e.target.value,
                                  }))
                                }
                                placeholder="e.g., DGX Spark 1"
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                              />
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                SSH Host / IP / Alias
                              </span>
                              <input
                                type="text"
                                required
                                value={tunnelForm.ssh_host}
                                onChange={(e) =>
                                  setTunnelForm((p) => ({
                                    ...p,
                                    ssh_host: e.target.value,
                                  }))
                                }
                                placeholder="192.168.1.50 or dgx-spark-1"
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                              />
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                SSH Port
                              </span>
                              <input
                                type="number"
                                min={1}
                                max={65535}
                                value={tunnelForm.ssh_port}
                                onChange={(e) =>
                                  setTunnelForm((p) => ({
                                    ...p,
                                    ssh_port: parseInt(e.target.value, 10) || 22,
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink focus:outline-none focus:border-accent"
                              />
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                Username (Optional)
                              </span>
                              <input
                                type="text"
                                value={tunnelForm.ssh_user}
                                onChange={(e) =>
                                  setTunnelForm((p) => ({
                                    ...p,
                                    ssh_user: e.target.value,
                                  }))
                                }
                                placeholder="Leave blank for ~/.ssh/config"
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                              />
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                Identity Key Path
                              </span>
                              <input
                                type="text"
                                value={tunnelForm.identity_file}
                                onChange={(e) =>
                                  setTunnelForm((p) => ({
                                    ...p,
                                    identity_file: e.target.value,
                                  }))
                                }
                                placeholder="~/.ssh/id_ed25519"
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                              />
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                ProxyJump Bastion (Optional)
                              </span>
                              <input
                                type="text"
                                value={tunnelForm.proxy_jump}
                                onChange={(e) =>
                                  setTunnelForm((p) => ({
                                    ...p,
                                    proxy_jump: e.target.value,
                                  }))
                                }
                                placeholder="jump@bastion.example.com"
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                              />
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                Remote Host
                              </span>
                              <input
                                type="text"
                                required
                                value={tunnelForm.remote_host}
                                onChange={(e) =>
                                  setTunnelForm((p) => ({
                                    ...p,
                                    remote_host: e.target.value,
                                  }))
                                }
                                placeholder="127.0.0.1"
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink focus:outline-none focus:border-accent"
                              />
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                Remote Port
                              </span>
                              <input
                                type="number"
                                required
                                min={1}
                                max={65535}
                                value={tunnelForm.remote_port}
                                onChange={(e) =>
                                  setTunnelForm((p) => ({
                                    ...p,
                                    remote_port:
                                      parseInt(e.target.value, 10) || 8000,
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink focus:outline-none focus:border-accent"
                              />
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-medium text-ink">
                                Local Forward Port
                              </span>
                              <input
                                type="number"
                                required
                                min={1024}
                                max={65535}
                                value={tunnelForm.local_port}
                                onChange={(e) =>
                                  setTunnelForm((p) => ({
                                    ...p,
                                    local_port:
                                      parseInt(e.target.value, 10) || 18001,
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs font-mono text-ink focus:outline-none focus:border-accent"
                              />
                            </label>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-hairline">
                            <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
                              <input
                                type="checkbox"
                                checked={tunnelForm.auto_connect}
                                onChange={(e) =>
                                  setTunnelForm((p) => ({
                                    ...p,
                                    auto_connect: e.target.checked,
                                  }))
                                }
                                className="rounded border-hairline accent-[rgb(var(--lh-accent))]"
                              />
                              <span>Auto-connect tunnel when backend starts</span>
                            </label>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setTunnelFormOpen(false);
                                  setEditingTunnelId(null);
                                }}
                                className="px-3.5 py-2 rounded-xl text-xs font-medium text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={savingTunnel}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors disabled:opacity-50"
                              >
                                {savingTunnel ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Save className="h-3.5 w-3.5" />
                                )}
                                {editingTunnelId
                                  ? "Save Tunnel"
                                  : "Create Tunnel"}
                              </button>
                            </div>
                          </div>
                        </form>
                      </div>
                    )}

                    {/* Tunnels List */}
                    {tunnels.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-hairline bg-card/60 p-6 text-center space-y-2">
                        <Network className="h-6 w-6 text-ink-faint mx-auto" />
                        <p className="text-xs font-medium text-ink">
                          No SSH tunnel profiles saved yet
                        </p>
                        <p className="text-[11px] text-ink-muted max-w-md mx-auto">
                          Create an SSH tunnel to securely forward your remote
                          DGX Spark vLLM or Ollama port to localhost in one
                          click.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {tunnels.map((tunnel) => {
                          const isConnected = tunnel.status === "connected";
                          const isConnecting = tunnel.status === "connecting";
                          const isError = tunnel.status === "error";
                          const isBusy = busyTunnelId === tunnel.id;
                          const isConfirmingDelete =
                            confirmDeleteTunnelId === tunnel.id;

                          const statusPillClass = isConnected
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25"
                            : isConnecting
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25"
                            : isError
                            ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25"
                            : "bg-elevated text-ink-muted border-hairline";

                          const sshTarget = `${
                            tunnel.ssh_user ? `${tunnel.ssh_user}@` : ""
                          }${tunnel.ssh_host}:${tunnel.ssh_port}`;

                          return (
                            <div
                              key={tunnel.id}
                              className="rounded-2xl bg-card border border-hairline p-4 space-y-2.5"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0 flex-1 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h3 className="text-sm font-semibold text-ink">
                                      {tunnel.name}
                                    </h3>
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border capitalize ${statusPillClass}`}
                                    >
                                      {isConnecting ? (
                                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                      ) : (
                                        <span
                                          className={`h-1.5 w-1.5 rounded-full ${
                                            isConnected
                                              ? "bg-emerald-500"
                                              : isError
                                              ? "bg-rose-500"
                                              : "bg-ink-faint"
                                          }`}
                                        />
                                      )}
                                      {tunnel.status}
                                      {isConnected && tunnel.pid
                                        ? ` • PID ${tunnel.pid}`
                                        : ""}
                                    </span>
                                    {tunnel.auto_connect && (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-canvas text-ink-faint border border-hairline">
                                        Auto-connect
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-muted">
                                    <span className="font-mono text-ink">
                                      {sshTarget}
                                    </span>
                                    {tunnel.proxy_jump && (
                                      <span className="font-mono text-[10px] text-ink-faint">
                                        via {tunnel.proxy_jump}
                                      </span>
                                    )}
                                    <span className="font-mono text-ink-faint">
                                      → {tunnel.remote_host}:{tunnel.remote_port}
                                    </span>
                                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-canvas border border-hairline font-mono text-[11px] text-ink">
                                      {tunnel.local_url}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void copyToClipboard(
                                            `tunnel-${tunnel.id}`,
                                            tunnel.local_url,
                                            "tunnel URL"
                                          )
                                        }
                                        title="Copy local URL"
                                        className="text-ink-faint hover:text-ink"
                                      >
                                        {copiedKey === `tunnel-${tunnel.id}` ? (
                                          <Check className="h-3 w-3 text-emerald-500" />
                                        ) : (
                                          <Copy className="h-3 w-3" />
                                        )}
                                      </button>
                                    </span>
                                  </div>
                                </div>

                                {/* Tunnel Controls */}
                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleToggleTunnelConnection(tunnel)
                                    }
                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium border transition-colors disabled:opacity-50 ${
                                      isConnected || isConnecting
                                        ? "bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/30"
                                        : "bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                    }`}
                                  >
                                    {isBusy ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : isConnected || isConnecting ? (
                                      <Square className="h-3 w-3" />
                                    ) : (
                                      <Play className="h-3 w-3" />
                                    )}
                                    {isConnected || isConnecting
                                      ? "Disconnect"
                                      : "Connect"}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      openEndpointFormFromTunnel(tunnel)
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-canvas hover:bg-elevated border border-hairline text-ink transition-colors"
                                    title="Pre-fill a new model endpoint pointed at this tunnel"
                                  >
                                    <Sparkles className="h-3 w-3 text-accent" />
                                    Create Model Endpoint
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => openEditTunnelForm(tunnel)}
                                    title="Edit tunnel"
                                    className="p-1.5 rounded-lg bg-canvas hover:bg-elevated border border-hairline text-ink-muted hover:text-ink transition-colors"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>

                                  {isConfirmingDelete ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleDeleteTunnel(tunnel)
                                      }
                                      className="px-2 py-1 rounded-lg text-[11px] font-medium bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35 hover:bg-rose-500/25 transition-colors"
                                    >
                                      Delete?
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmDeleteTunnelId(tunnel.id)
                                      }
                                      title="Delete tunnel"
                                      className="p-1.5 rounded-lg bg-canvas hover:bg-rose-500/10 border border-hairline text-ink-muted hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              {tunnel.last_error && (
                                <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 flex items-start gap-2 text-[11px] text-rose-800 dark:text-rose-200">
                                  <AlertCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                                  <span className="font-mono break-all">
                                    {tunnel.last_error}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <div className="border-t border-hairline" />

                  {/* SECTION C: TASK MODEL ROUTING & CLOUD CLIs SIDE-BY-SIDE */}
                  <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    {/* Detected Providers & Cloud CLIs */}
                    <div className="rounded-2xl bg-card border border-hairline p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <Cpu className="h-4 w-4 text-accent" />
                            <h3 className="font-editorial text-base font-semibold text-ink">
                              Cloud CLIs &amp; Active Providers
                            </h3>
                          </div>
                          <p className="text-[11px] text-ink-muted mt-0.5">
                            Detected local CLIs alongside your enabled custom
                            GPU endpoints.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void refreshProviders()}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                          title="Re-scan available providers"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="space-y-2">
                        {providers.map((provider) => {
                          const active = selectedProvider === provider.id;
                          return (
                            <div
                              key={provider.id}
                              className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border ${
                                active
                                  ? "bg-accent/[0.06] border-accent/35"
                                  : "bg-canvas border-hairline"
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`h-2 w-2 rounded-full shrink-0 ${
                                      provider.available
                                        ? "bg-emerald-500"
                                        : "bg-ink-faint/50"
                                    }`}
                                  />
                                  <span className="text-xs font-medium text-ink truncate">
                                    {provider.name}
                                  </span>
                                  {!provider.id.startsWith("endpoint:") && (
                                    <span className="text-[10px] font-mono text-ink-faint">
                                      {provider.id}
                                    </span>
                                  )}
                                </div>
                                {(provider.notes || provider.path) && (
                                  <p className="text-[10px] text-ink-faint pl-4 truncate mt-0.5">
                                    {provider.notes || provider.path}
                                  </p>
                                )}
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium ${
                                    provider.available
                                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                      : "bg-elevated text-ink-faint"
                                  }`}
                                >
                                  {provider.available ? "Ready" : "Missing"}
                                </span>

                                <button
                                  type="button"
                                  disabled={active}
                                  onClick={() => {
                                    setSelectedProvider(provider.id);
                                    pushToast({
                                      kind: "info",
                                      title: `Active provider: ${provider.name}`,
                                    });
                                  }}
                                  className={`px-2 py-1 rounded-lg text-[10px] font-medium border transition-colors ${
                                    active
                                      ? "bg-accent/15 text-accent border-accent/30"
                                      : "bg-card hover:bg-elevated text-ink border-hairline"
                                  }`}
                                >
                                  {active ? "Active" : "Use"}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Task Model Routing */}
                    <div className="rounded-2xl bg-card border border-hairline p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <Layers className="h-4 w-4 text-accent" />
                            <h3 className="font-editorial text-base font-semibold text-ink">
                              Task Model Routing
                            </h3>
                          </div>
                          <p className="text-[11px] text-ink-muted mt-0.5">
                            Assign specific local or cloud models to each
                            workflow stage.
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 text-[11px]">
                          {savingRouting && (
                            <span className="inline-flex items-center gap-1 text-ink-muted">
                              <Loader2 className="h-3 w-3 animate-spin text-accent" />
                              Saving…
                            </span>
                          )}
                          {routingSavedNotice && !savingRouting && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                              <Check className="h-3 w-3" />
                              Saved
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="space-y-3">
                        {ROUTING_FIELDS.map((field) => {
                          const currentVal = routingDraft[field.key] ?? "";
                          return (
                            <label
                              key={field.key}
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-hairline/70 last:border-b-0 last:pb-0"
                            >
                              <div className="min-w-0">
                                <span className="block text-xs font-medium text-ink">
                                  {field.label}
                                </span>
                                <span className="block text-[10px] text-ink-faint">
                                  {field.description}
                                </span>
                              </div>
                              <select
                                value={currentVal}
                                disabled={savingRouting}
                                onChange={(e) =>
                                  void handleRoutingChange(
                                    field.key,
                                    e.target.value
                                  )
                                }
                                className="sm:w-52 shrink-0 px-2.5 py-1.5 rounded-xl bg-canvas border border-hairline text-xs text-ink focus:outline-none focus:border-accent"
                              >
                                {field.allowDefaultFallback && (
                                  <option value="">
                                    Use Default ({providerName(providers, routingDraft.default_provider)})
                                  </option>
                                )}
                                {currentVal &&
                                  !providers.some((p) => p.id === currentVal) && (
                                    <option value={currentVal}>
                                      {providerName(providers, currentVal)} (Saved)
                                    </option>
                                  )}
                                {providers.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                    {p.available ? "" : " — Unavailable"}
                                  </option>
                                ))}
                              </select>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </section>
                </div>
              )}

              {/* ========================================================= */}
              {/* TAB 2: APPEARANCE & THEME                                 */}
              {/* ========================================================= */}
              {activeTab === "appearance" && (
                <div className="space-y-6">
                  {/* Light / Dark Mode + Studio CTA */}
                  <section className="rounded-2xl bg-card border border-hairline p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-editorial text-lg font-semibold text-ink">
                          Appearance Mode
                        </h2>
                        <p className="text-xs text-ink-muted mt-0.5">
                          Switch between warm editorial parchment and dark
                          studio contrast.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setCustomizerOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
                        >
                          <Sliders className="h-3.5 w-3.5" />
                          Open Full Theme &amp; Font Studio
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            resetTheme();
                            softSyncTheme();
                            pushToast({
                              kind: "info",
                              title: "Reset theme to Claude Editorial default",
                            });
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-canvas hover:bg-elevated border border-hairline text-ink-muted hover:text-ink transition-colors"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reset Default
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-elevated border border-hairline max-w-md">
                      <button
                        type="button"
                        onClick={() => {
                          setMode("light");
                          softSyncTheme();
                        }}
                        className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-medium transition-all ${
                          mode === "light"
                            ? "bg-card text-ink shadow-sm border border-hairline"
                            : "text-ink-muted hover:text-ink border border-transparent"
                        }`}
                      >
                        <Sun className="h-3.5 w-3.5 text-amber-500" />
                        Light Mode
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMode("dark");
                          softSyncTheme();
                        }}
                        className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-medium transition-all ${
                          mode === "dark"
                            ? "bg-card text-ink shadow-sm border border-hairline"
                            : "text-ink-muted hover:text-ink border border-transparent"
                        }`}
                      >
                        <Moon className="h-3.5 w-3.5 text-accent" />
                        Dark Mode
                      </button>
                    </div>
                  </section>

                  {/* Active Palette & Typography Summary */}
                  <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-2xl bg-card border border-hairline p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold text-ink">
                          Active Color Palette
                        </h3>
                        <span className="text-[11px] text-ink-muted">
                          {activePreset ? activePreset.name : "Custom Colors"}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            ["canvas", "Canvas"],
                            ["sidebar", "Sidebar"],
                            ["surface", "Surface"],
                            ["accent", "Accent"],
                            ["ink", "Ink"],
                            ["border", "Border"],
                          ] as const
                        ).map(([key, label]) => (
                          <div
                            key={key}
                            className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-canvas border border-hairline"
                          >
                            <span
                              className="h-4 w-4 rounded-full border border-ink/20 shrink-0"
                              style={{ backgroundColor: colors[key] }}
                            />
                            <div className="min-w-0">
                              <p className="text-[11px] font-medium text-ink leading-tight">
                                {label}
                              </p>
                              <p className="text-[10px] font-mono text-ink-faint truncate">
                                {colors[key]}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-card border border-hairline p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-semibold text-ink">
                            UI &amp; Editorial Typography
                          </h3>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-elevated text-ink-muted border border-hairline">
                            {activeFontSummary}
                          </span>
                        </div>
                        <p className="font-editorial text-lg text-ink">
                          Master mental models calmly and deeply.
                        </p>
                        <p className="text-xs text-ink-muted">
                          Fine-tune custom surface colors, curated serif/sans
                          stacks, or pick any font installed on your Mac.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => setCustomizerOpen(true)}
                        className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium bg-canvas hover:bg-elevated border border-hairline text-ink transition-colors"
                      >
                        <Palette className="h-3.5 w-3.5 text-accent" />
                        Customize Colors &amp; Fonts
                      </button>
                    </div>
                  </section>

                  {/* Quick Theme Presets Grid */}
                  <section className="rounded-2xl bg-card border border-hairline p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="font-editorial text-base font-semibold text-ink">
                          Quick Theme Presets
                        </h3>
                        <p className="text-[11px] text-ink-muted">
                          Click any palette to preview live and persist to your
                          workspace.
                        </p>
                      </div>

                      <div className="inline-flex p-1 rounded-xl bg-elevated border border-hairline">
                        <button
                          type="button"
                          onClick={() => setAppearancePresetFilter("current")}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors capitalize ${
                            appearancePresetFilter === "current"
                              ? "bg-card text-ink shadow-sm"
                              : "text-ink-muted hover:text-ink"
                          }`}
                        >
                          {mode} ({THEME_PRESETS.filter((p) => p.mode === mode).length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setAppearancePresetFilter("all")}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                            appearancePresetFilter === "all"
                              ? "bg-card text-ink shadow-sm"
                              : "text-ink-muted hover:text-ink"
                          }`}
                        >
                          All ({THEME_PRESETS.length})
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {visiblePresets.map((preset) => {
                        const selected = presetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              applyPreset(preset.id);
                              softSyncTheme();
                            }}
                            className={`text-left rounded-xl p-3 border transition-all space-y-2 ${
                              selected
                                ? "border-accent bg-accent/[0.06] ring-1 ring-accent/25"
                                : "border-hairline bg-canvas hover:bg-elevated/60"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex items-center gap-1">
                                {(
                                  [
                                    "canvas",
                                    "sidebar",
                                    "surface",
                                    "accent",
                                  ] as const
                                ).map((swatchKey) => (
                                  <span
                                    key={swatchKey}
                                    className="h-3 w-3 rounded-full border border-ink/20"
                                    style={{
                                      backgroundColor: preset.colors[swatchKey],
                                    }}
                                  />
                                ))}
                              </span>
                              {selected && (
                                <Check className="h-3.5 w-3.5 text-accent shrink-0" />
                              )}
                            </div>
                            <div>
                              <p className="text-xs font-semibold text-ink truncate">
                                {preset.name}
                              </p>
                              <p className="text-[10px] text-ink-faint truncate">
                                {preset.tagline}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* Monaco Protection Note */}
                  <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-sidebar border border-hairline">
                    <Code2 className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                    <p className="text-xs text-ink-muted leading-relaxed">
                      <strong className="font-medium text-ink">
                        Monaco Code Editor protection:
                      </strong>{" "}
                      The interactive code editor in Study Studio and Code
                      Review Arena always preserves its dedicated monospace font
                      and dark syntax theme across every appearance preset.
                    </p>
                  </div>
                </div>
              )}

              {/* ========================================================= */}
              {/* TAB 3: VOICE & AUDIO                                      */}
              {/* ========================================================= */}
              {activeTab === "voice" && (
                <div className="space-y-6">
                  {/* Detected STT & TTS Engines */}
                  <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-2xl bg-card border border-hairline p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <Mic className="h-4 w-4 text-accent" />
                        <h3 className="font-editorial text-base font-semibold text-ink">
                          Speech-to-Text (STT) Engines
                        </h3>
                      </div>

                      <div className="space-y-2">
                        {(voiceStatus?.stt_engines ?? []).map((engine) => (
                          <div
                            key={engine.id}
                            className="flex items-start justify-between gap-2 px-3 py-2.5 rounded-xl bg-canvas border border-hairline"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`h-2 w-2 rounded-full shrink-0 ${
                                    engine.available
                                      ? "bg-emerald-500"
                                      : "bg-ink-faint/50"
                                  }`}
                                />
                                <span className="text-xs font-medium text-ink">
                                  {engine.name}
                                </span>
                                <span className="text-[10px] font-mono text-ink-faint">
                                  {engine.id}
                                </span>
                              </div>
                              {engine.notes && (
                                <p className="text-[10px] text-ink-faint pl-4 mt-0.5">
                                  {engine.notes}
                                </p>
                              )}
                            </div>
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium shrink-0 ${
                                engine.available
                                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  : "bg-elevated text-ink-faint"
                              }`}
                            >
                              {engine.available ? "Ready" : "Not Installed"}
                            </span>
                          </div>
                        ))}
                        {(!voiceStatus ||
                          voiceStatus.stt_engines.length === 0) && (
                          <p className="text-xs text-ink-muted">
                            No STT engines reported by backend.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-card border border-hairline p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <Volume2 className="h-4 w-4 text-accent" />
                        <h3 className="font-editorial text-base font-semibold text-ink">
                          Text-to-Speech (TTS) Engines
                        </h3>
                      </div>

                      <div className="space-y-2">
                        {(voiceStatus?.tts_engines ?? []).map((engine) => (
                          <div
                            key={engine.id}
                            className="flex items-start justify-between gap-2 px-3 py-2.5 rounded-xl bg-canvas border border-hairline"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`h-2 w-2 rounded-full shrink-0 ${
                                    engine.available
                                      ? "bg-emerald-500"
                                      : "bg-ink-faint/50"
                                  }`}
                                />
                                <span className="text-xs font-medium text-ink">
                                  {engine.name}
                                </span>
                                <span className="text-[10px] font-mono text-ink-faint">
                                  {engine.id}
                                </span>
                              </div>
                              {engine.notes && (
                                <p className="text-[10px] text-ink-faint pl-4 mt-0.5">
                                  {engine.notes}
                                </p>
                              )}
                            </div>
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium shrink-0 ${
                                engine.available
                                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  : "bg-elevated text-ink-faint"
                              }`}
                            >
                              {engine.available ? "Ready" : "Not Installed"}
                            </span>
                          </div>
                        ))}
                        {(!voiceStatus ||
                          voiceStatus.tts_engines.length === 0) && (
                          <p className="text-xs text-ink-muted">
                            No TTS engines reported by backend.
                          </p>
                        )}
                      </div>
                    </div>
                  </section>

                  {/* Voice Settings Form */}
                  <form
                    onSubmit={(e) => void handleSaveVoiceSettings(e)}
                    className="rounded-2xl bg-card border border-hairline p-5 space-y-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="font-editorial text-base font-semibold text-ink">
                          Speaking Mode Preferences
                        </h3>
                        <p className="text-[11px] text-ink-muted">
                          Choose active STT/TTS backends, voice persona, and
                          speech pacing.
                        </p>
                      </div>
                      {voiceDirty && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                          Unsaved changes
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-ink">
                          STT Engine
                        </span>
                        <select
                          value={voiceDraft.stt_engine}
                          onChange={(e) =>
                            setVoiceDraft((p) => ({
                              ...p,
                              stt_engine: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs text-ink focus:outline-none focus:border-accent"
                        >
                          {(voiceStatus?.stt_engines ?? []).length === 0 && (
                            <option value={voiceDraft.stt_engine}>
                              {voiceDraft.stt_engine}
                            </option>
                          )}
                          {(voiceStatus?.stt_engines ?? []).map((eng) => (
                            <option key={eng.id} value={eng.id}>
                              {eng.name} ({eng.id})
                              {eng.available ? "" : " — Unavailable"}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-ink">
                          TTS Engine
                        </span>
                        <select
                          value={voiceDraft.tts_engine}
                          onChange={(e) =>
                            setVoiceDraft((p) => ({
                              ...p,
                              tts_engine: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs text-ink focus:outline-none focus:border-accent"
                        >
                          {(voiceStatus?.tts_engines ?? []).length === 0 && (
                            <option value={voiceDraft.tts_engine}>
                              {voiceDraft.tts_engine}
                            </option>
                          )}
                          {(voiceStatus?.tts_engines ?? []).map((eng) => (
                            <option key={eng.id} value={eng.id}>
                              {eng.name} ({eng.id})
                              {eng.available ? "" : " — Unavailable"}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-ink">
                          Voice Name
                        </span>
                        <input
                          type="text"
                          value={voiceDraft.tts_voice}
                          onChange={(e) =>
                            setVoiceDraft((p) => ({
                              ...p,
                              tts_voice: e.target.value,
                            }))
                          }
                          placeholder="Samantha, Alex, af_heart..."
                          className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="flex items-center justify-between rounded-xl bg-canvas border border-hairline px-3.5 py-2.5">
                        <div>
                          <p className="text-xs font-medium text-ink">
                            Auto-Speak Replies
                          </p>
                          <p className="text-[10px] text-ink-faint">
                            Read tutor responses aloud automatically
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={voiceDraft.auto_speak}
                          onClick={() =>
                            setVoiceDraft((p) => ({
                              ...p,
                              auto_speak: !p.auto_speak,
                            }))
                          }
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                            voiceDraft.auto_speak
                              ? "bg-accent"
                              : "bg-elevated border border-hairline"
                          }`}
                        >
                          <span
                            className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                            style={{
                              transform: voiceDraft.auto_speak
                                ? "translateX(18px)"
                                : "translateX(3px)",
                            }}
                          />
                        </button>
                      </div>

                      <div className="flex items-center justify-between rounded-xl bg-canvas border border-hairline px-3.5 py-2.5">
                        <div>
                          <p className="text-xs font-medium text-ink">
                            Hands-Free VAD
                          </p>
                          <p className="text-[10px] text-ink-faint">
                            Auto-detect pauses while speaking
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={voiceDraft.vad_enabled}
                          onClick={() =>
                            setVoiceDraft((p) => ({
                              ...p,
                              vad_enabled: !p.vad_enabled,
                            }))
                          }
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                            voiceDraft.vad_enabled
                              ? "bg-accent"
                              : "bg-elevated border border-hairline"
                          }`}
                        >
                          <span
                            className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                            style={{
                              transform: voiceDraft.vad_enabled
                                ? "translateX(18px)"
                                : "translateX(3px)",
                            }}
                          />
                        </button>
                      </div>

                      <div className="rounded-xl bg-canvas border border-hairline px-3.5 py-2.5 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-ink">
                            Speech Rate
                          </span>
                          <span className="text-[11px] font-mono text-ink-muted">
                            {voiceDraft.speech_rate.toFixed(2)}×
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.7}
                          max={1.6}
                          step={0.05}
                          value={voiceDraft.speech_rate}
                          onChange={(e) =>
                            setVoiceDraft((p) => ({
                              ...p,
                              speech_rate: parseFloat(e.target.value),
                            }))
                          }
                          className="w-full accent-[rgb(var(--lh-accent))]"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-hairline">
                      <button
                        type="submit"
                        disabled={savingVoice}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors disabled:opacity-50"
                      >
                        {savingVoice ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        Save Voice Settings
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* ========================================================= */}
              {/* TAB 4: GENERAL & DATA                                     */}
              {/* ========================================================= */}
              {activeTab === "general" && (
                <div className="space-y-6">
                  {/* Local Harness Status & Storage Paths */}
                  <section className="rounded-2xl bg-card border border-hairline p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-hairline">
                      <div>
                        <h2 className="font-editorial text-lg font-semibold text-ink">
                          Local Harness &amp; Workspace Data
                        </h2>
                        <p className="text-xs text-ink-muted mt-0.5">
                          All topics, notes, coding labs, and settings stay
                          local on your machine.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                            backendConnected
                              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25"
                              : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25"
                          }`}
                        >
                          {backendConnected ? (
                            <Wifi className="h-3 w-3" />
                          ) : (
                            <WifiOff className="h-3 w-3" />
                          )}
                          {backendConnected ? "Connected" : "Offline"}
                        </span>
                        <span className="px-2.5 py-1 rounded-full text-[11px] font-mono bg-elevated text-ink-muted border border-hairline">
                          v{appSettings?.version || backendVersion || "—"}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {(
                        [
                          {
                            id: "db",
                            label: "SQLite Database",
                            path: appSettings?.db_path ?? "",
                            openTarget: appSettings?.db_path
                              ? getParentDirectory(appSettings.db_path)
                              : "",
                          },
                          {
                            id: "workspaces",
                            label: "Coding Labs Folder",
                            path: appSettings?.workspaces_dir ?? "",
                            openTarget: appSettings?.workspaces_dir ?? "",
                          },
                          {
                            id: "exports",
                            label: "Obsidian Exports Folder",
                            path: appSettings?.exports_dir ?? "",
                            openTarget: appSettings?.exports_dir ?? "",
                          },
                        ] as const
                      ).map((row) => (
                        <div
                          key={row.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 rounded-xl bg-canvas border border-hairline"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-ink">
                              {row.label}
                            </p>
                            <p className="text-[11px] font-mono text-ink-muted truncate mt-0.5">
                              {row.path || "Unavailable (backend offline)"}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {row.path && (
                              <button
                                type="button"
                                onClick={() =>
                                  void copyToClipboard(
                                    `path-${row.id}`,
                                    row.path,
                                    row.label
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-card hover:bg-elevated border border-hairline text-ink-muted hover:text-ink transition-colors"
                              >
                                {copiedKey === `path-${row.id}` ? (
                                  <Check className="h-3 w-3 text-emerald-500" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                Copy
                              </button>
                            )}

                            {isElectron && row.openTarget && (
                              <button
                                type="button"
                                onClick={() =>
                                  void window.learningDesktop?.openPath(
                                    row.openTarget
                                  )
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium bg-card hover:bg-elevated border border-hairline text-ink transition-colors"
                              >
                                <FolderOpen className="h-3.5 w-3.5 text-accent" />
                                Open in Finder
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {!isElectron && (
                      <p className="text-[11px] text-ink-faint">
                        Tip: Launch the macOS Desktop Electron app to enable
                        1-click <strong>Open in Finder</strong> buttons for
                        workspace folders.
                      </p>
                    )}
                  </section>

                  {/* Interactive Onboarding Tutorial Controls */}
                  <section className="rounded-2xl bg-card border border-hairline p-5">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <div className="h-10 w-10 rounded-xl bg-accent/15 border border-accent/25 flex items-center justify-center shrink-0">
                          <GraduationCap className="h-5 w-5 text-accent" />
                        </div>
                        <div>
                          <h3 className="font-editorial text-base font-semibold text-ink">
                            Interactive Onboarding Tutorial
                          </h3>
                          <p className="text-xs text-ink-muted mt-0.5">
                            Replay the click-reactive walkthrough for creating a
                            topic, navigating roadmaps, coding labs, and code
                            reviews.
                          </p>
                          <p className="text-[11px] text-ink-faint mt-1">
                            {completedTutorialStages.length} walkthrough stage
                            {completedTutorialStages.length === 1 ? "" : "s"}{" "}
                            completed
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openTutorial(0)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
                        >
                          <Play className="h-3.5 w-3.5" />
                          Replay Walkthrough
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            resetTutorialProgress();
                            pushToast({
                              kind: "info",
                              title: "Tutorial progress reset",
                              description:
                                "Click Replay Walkthrough anytime to start from Step 1.",
                            });
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-canvas hover:bg-elevated border border-hairline text-ink-muted hover:text-ink transition-colors"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reset Progress
                        </button>
                      </div>
                    </div>
                  </section>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
