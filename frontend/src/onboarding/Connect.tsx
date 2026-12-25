import React, { useEffect, useState } from "react";
import { ArrowRight, ChevronDown, Code2, Layers, Monitor, Network, RotateCcw } from "../components/icons";
import { api } from "../api/client";
import type { ModelEndpointCreate, SSHTunnel } from "../types/api";
import { Segments } from "../components/Segments";
import { CommandLine, Labeled, Place, Step, Waiting, Way } from "./parts";
import { useOnboarding, type Choice } from "./store";
import { CLI_APPS, OLLAMA_URL, useFound, type CliApp } from "./useFound";

const APP_NAMES: Record<CliApp, { name: string; plan: string; company: string }> = {
  claude: { name: "Claude Code", plan: "Your Claude plan", company: "Anthropic" },
  codex: { name: "Codex", plan: "Your ChatGPT plan", company: "OpenAI" },
  gemini: { name: "Gemini", plan: "Your Google account", company: "Google" },
};

export const isCliApp = (choice: Choice | null): choice is CliApp =>
  CLI_APPS.includes(choice as CliApp);

const message = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong.");

/** Step 3: one short set of steps per kind of model, beside where your words travel. */
export const Connect: React.FC = () => {
  const { choice, update } = useOnboarding();
  // The first tab is the app they came in with, or the one they'd most likely have
  const [app, setApp] = useState<CliApp>(isCliApp(choice) ? choice : "claude");
  useEffect(() => {
    if (isCliApp(choice)) setApp(choice);
  }, [choice]);

  const tabs = (
    <Segments
      label="Way to connect"
      value={choice === null || choice === "demo" ? app : choice}
      onChange={(id) => update({ choice: id })}
      options={[
        { id: app as Choice, name: APP_NAMES[app].name },
        { id: "key", name: "API key" },
        { id: "ollama", name: "Ollama" },
        { id: "computer", name: "Other computer" },
      ]}
    />
  );

  if (choice === "key") return <WithKey tabs={tabs} />;
  if (choice === "ollama") return <WithOllama tabs={tabs} />;
  if (choice === "computer") return <WithComputer tabs={tabs} />;
  return <WithApp app={app} tabs={tabs} />;
};

/** Save the model as an endpoint, or change the one made earlier in setup, and go test it. */
async function saveAndTest(endpoint: ModelEndpointCreate, keyService: string | null = null) {
  const { endpointId, update, goTo } = useOnboarding.getState();
  let id = endpointId;
  if (id) {
    try {
      await api.updateModelEndpoint(id, endpoint);
    } catch {
      id = null; // deleted meanwhile
    }
  }
  if (!id) id = (await api.createModelEndpoint(endpoint)).id;
  update({ endpointId: id, keyService, providerId: `endpoint:${id}` });
  goTo(4);
  void useOnboarding.getState().runTest();
}

const TestButton: React.FC<{ disabled?: boolean; label?: string }> = ({ disabled, label = "Test it" }) => (
  <button type="submit" disabled={disabled} className="btn-main btn-lg disabled:opacity-50">
    {label}
    <ArrowRight className="h-5 w-5" />
  </button>
);

const Problem: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p role="alert" className="px-3.5 py-2.5 rounded-lg bg-alert-soft text-[15px] leading-snug">
    {children}
  </p>
);

const Path: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex flex-col items-center">{children}</div>
);

const WithApp: React.FC<{ app: CliApp; tabs: React.ReactNode }> = ({ app, tabs }) => {
  const { goTo, update, runTest } = useOnboarding();
  const { apps, refresh } = useFound();
  const status = apps[app];
  const { name, plan, company } = APP_NAMES[app];

  let title = `Looking for ${name}`;
  let body: React.ReactNode = <Waiting>One moment</Waiting>;
  if (status && !status.installed) {
    title = `Install ${name}`;
    body = (
      <>
        <p className="text-[16px] leading-normal">Open Terminal, paste this and press Return.</p>
        <CommandLine command={status.install_command} />
        <p className="text-[16px] leading-normal">Then sign in with this.</p>
        <CommandLine command={status.sign_in_command} />
      </>
    );
  } else if (status && status.signed_in === false) {
    title = `Sign in to ${name}`;
    body = (
      <>
        <p className="text-[16px] leading-normal">
          It’s installed, but not signed in. Open Terminal, paste this and follow the steps.
        </p>
        <CommandLine command={status.sign_in_command} />
      </>
    );
  } else if (status) {
    title = status.signed_in ? `You’re signed in to ${name}` : `${name} is installed`;
    body = (
      <>
        <p className="text-[16px] leading-normal">
          {status.signed_in
            ? "Test it to make sure it answers. That uses a tiny bit of your plan."
            : "If you’ve signed in to it before, you’re ready. Test it to find out."}
        </p>
        {!status.signed_in && <CommandLine command={status.sign_in_command} />}
      </>
    );
  }
  const waiting = status && (!status.installed || status.signed_in === false);

  return (
    <Step
      title={title}
      onBack={() => goTo(2)}
      onSubmit={() => {
        if (!status?.installed) return;
        update({ providerId: app });
        goTo(4);
        void runTest();
      }}
      actions={<TestButton disabled={!status?.installed} />}
      picture={
        <Path>
          <Place name="Educat" note="On this Mac" />
          <Way label="Your question" />
          <Place
            icon={Code2}
            name={name}
            note={waiting ? (status.installed ? "Not signed in" : "Not installed") : "Also on this Mac"}
            className={waiting ? "bg-alert-soft" : undefined}
          />
          <Way label={plan} broken={waiting} />
          <Place icon={Network} name={company} note="Runs the model" className="bg-go-soft" />
        </Path>
      }
    >
      {tabs}
      <div className="min-h-[230px] flex flex-col items-stretch gap-3">
        {body}
        {waiting && (
          <button type="button" onClick={refresh} className="btn-tool self-start">
            <RotateCcw className="h-[18px] w-[18px]" />
            Check again
          </button>
        )}
      </div>
    </Step>
  );
};

const SERVICES = [
  { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1" },
  { id: "together", name: "Together", url: "https://api.together.ai/v1" },
  { id: "other", name: "Another service", url: "" },
];

const WithKey: React.FC<{ tabs: React.ReactNode }> = ({ tabs }) => {
  const { goTo, endpointId, keyService } = useOnboarding();
  const [service, setService] = useState(
    SERVICES.find((s) => s.id === keyService || s.url === keyService)?.id ?? "openrouter"
  );
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const [models, setModels] = useState<string[] | null>(null);
  const [inKeychain, setInKeychain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSettings()
      .then((settings) => setInKeychain(settings.key_storage === "keychain"))
      .catch(() => undefined);
  }, []);

  const chosen = SERVICES.find((s) => s.id === service) ?? SERVICES[0];
  const address = (chosen.url || url).trim();
  // A saved key is only ever reused for the service it was given for
  const hasSavedKey = Boolean(endpointId) && keyService === address;
  const ready = Boolean(address && (key.trim() || hasSavedKey) && model.trim());

  const loadModels = async () => {
    if (!address || !key.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.testAdhocEndpoint({ base_url: address, api_key: key.trim() });
      if (result.ok) setModels(result.models);
      else setError(result.error ?? "The service didn’t answer.");
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await saveAndTest(
        {
          name: `${model.trim()} (${chosen.url ? chosen.name : new URL(address).hostname})`,
          base_url: address,
          model_id: model.trim(),
          provider_type: "openai_compat",
          tunnel_id: null,
          max_tokens: 8192,
          history_depth: 6,
          ...(key.trim() ? { api_key: key.trim() } : {}),
        },
        address
      );
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Step
      title="Paste your key"
      onBack={() => goTo(2)}
      onSubmit={() => void submit()}
      actions={<TestButton disabled={!ready || busy} />}
      picture={
        <Path>
          <Place name="Educat" note="On this Mac" />
          <Way label="Your question and key" />
          <Place
            icon={Network}
            name={chosen.url ? chosen.name : "Your service"}
            note="Runs the model"
            className="bg-go-soft"
          />
        </Path>
      }
    >
      {tabs}
      <div className="min-h-[230px] flex flex-col gap-3.5">
        <Labeled label="Service">
          <select
            value={service}
            onChange={(e) => {
              setService(e.target.value);
              setModels(null);
            }}
            className="field font-normal"
          >
            {SERVICES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Labeled>
        {!chosen.url && (
          <Labeled label="Its web address" note="From the service’s docs, for “OpenAI-compatible” use.">
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://"
              className="field font-mono font-normal text-[15px]"
            />
          </Labeled>
        )}
        <Labeled
          label="API key"
          note={`${inKeychain ? "Kept in your Mac’s Keychain." : "Kept on this computer."} Only sent to the service you choose.`}
        >
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onBlur={() => models === null && void loadModels()}
            placeholder={hasSavedKey ? "Saved. Type to replace it" : undefined}
            className="field font-mono font-normal"
          />
        </Labeled>
        <Labeled label="Model" note={models && `${models.length} to choose from. Start typing to find one.`}>
          <input
            list="setup-models"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="The model’s name"
            spellCheck={false}
            className="field font-mono font-normal text-[15px]"
          />
          <datalist id="setup-models">
            {models?.map((id) => <option key={id} value={id} />)}
          </datalist>
        </Labeled>
        {error && <Problem>{error}</Problem>}
      </div>
    </Step>
  );
};

const WithOllama: React.FC<{ tabs: React.ReactNode }> = ({ tabs }) => {
  const { goTo } = useOnboarding();
  const { ollama, refresh } = useFound();
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const model = picked && ollama?.includes(picked) ? picked : (ollama?.[0] ?? null);

  const submit = async () => {
    if (!model || busy) return;
    setBusy(true);
    try {
      await saveAndTest({
        name: `${model} (Ollama)`,
        base_url: OLLAMA_URL,
        api_key: "",
        model_id: model,
        provider_type: "ollama",
        tunnel_id: null,
        max_tokens: 8192,
        history_depth: 20,
      });
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Step
      title={ollama === null ? "Open Ollama" : ollama?.length === 0 ? "Get a model" : "Pick a model"}
      onBack={() => goTo(2)}
      onSubmit={() => void submit()}
      actions={<TestButton disabled={!model || busy} />}
      picture={
        <div className="flex flex-col items-center gap-4 px-6 pt-7 pb-5 border-2 border-dashed border-ink/60 rounded-2xl">
          <Path>
            <Place name="Educat" note="On this Mac" />
            <Way label="Never leaves your Mac" />
            <Place icon={Layers} name="Ollama" note="Runs the model" className="bg-go-soft" />
          </Path>
          <p className="text-[15px] font-semibold">Works offline</p>
        </div>
      }
    >
      {tabs}
      <div className="min-h-[230px] flex flex-col gap-3">
        {ollama === undefined && <Waiting>Looking for Ollama</Waiting>}
        {ollama === null && (
          <p className="text-[16px] leading-normal">
            It isn’t running on this Mac. Open it, or get it from ollama.com, then check again.
          </p>
        )}
        {ollama?.length === 0 && (
          <>
            <p className="text-[16px] leading-normal">
              Ollama is running but has no models yet. Get one in Terminal. This one is small.
            </p>
            <CommandLine command="ollama pull llama3.2" />
          </>
        )}
        {ollama && ollama.length > 0 && (
          <>
            <p className="text-[16px] leading-normal">
              These are on your Mac. Bigger ones teach better but answer more slowly.
            </p>
            <div className="max-h-[230px] overflow-y-auto flex flex-col gap-[7px]">
              {ollama.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={name === model}
                  onClick={() => setPicked(name)}
                  className="choice min-h-[50px] shrink-0"
                >
                  <Layers className="h-[23px] w-[23px] shrink-0" />
                  <span className="truncate font-mono text-[15px]">{name}</span>
                </button>
              ))}
            </div>
          </>
        )}
        {ollama !== undefined && !ollama?.length && (
          <button type="button" onClick={refresh} className="btn-tool self-start">
            <RotateCcw className="h-[18px] w-[18px]" />
            Check again
          </button>
        )}
        {error && <Problem>{error}</Problem>}
      </div>
    </Step>
  );
};

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

const TUNNEL_TRIES = 3;
const PROBES_PER_TRY = 16;

/** Open a tunnel and ask what is on the other side. A tunnel counts as "connected" as soon as
 *  ssh is running, which says little, so only an answer from the model server does here. The
 *  first try often fails while a proxy wakes up. */
async function reachModels(id: string, host: string): Promise<{ tunnel: SSHTunnel; models: string[] }> {
  let lastError = "";
  for (let attempt = 1; attempt <= TUNNEL_TRIES; attempt += 1) {
    let tunnel = await api.startSSHTunnel(id);
    for (let i = 0; i < PROBES_PER_TRY; i += 1) {
      const found = await api.testAdhocEndpoint({ base_url: tunnel.local_url });
      if (found.ok && found.models.length > 0) return { tunnel, models: found.models };
      await wait(600);
      tunnel = (await api.listSSHTunnels()).find((t) => t.id === id) ?? tunnel;
      if (tunnel.status !== "connected" && tunnel.status !== "connecting") break;
    }
    if (tunnel.status === "connected") {
      throw new Error(
        `${host} is there, but no model answered on port ${tunnel.remote_port}. Is the model running?`
      );
    }
    lastError = tunnel.last_error ?? "";
    await wait(1000);
  }
  throw new Error(`Couldn’t reach ${host}.${lastError ? ` ${lastError}` : ""}`);
}

const WithComputer: React.FC<{ tabs: React.ReactNode }> = ({ tabs }) => {
  const { goTo } = useOnboarding();
  const [host, setHost] = useState("");
  const [port, setPort] = useState("8000");
  const [more, setMore] = useState(false);
  const [user, setUser] = useState("");
  const [keyFile, setKeyFile] = useState("");
  const [jump, setJump] = useState("");
  const [doing, setDoing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tunnel, setTunnel] = useState<SSHTunnel | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");

  // Coming back to this step: show what was entered before
  useEffect(() => {
    const { tunnelId } = useOnboarding.getState();
    if (!tunnelId) return;
    void api
      .listSSHTunnels()
      .then((tunnels) => {
        const saved = tunnels.find((t) => t.id === tunnelId);
        if (!saved) return;
        setHost(saved.ssh_host);
        setPort(String(saved.remote_port));
        setUser(saved.ssh_user ?? "");
        setKeyFile(saved.identity_file ?? "");
        setJump(saved.proxy_jump ?? "");
      })
      .catch(() => undefined);
  }, []);

  const remotePort = Number(port);
  const valid = host.trim() !== "" && Number.isInteger(remotePort) && remotePort > 0 && remotePort < 65536;

  /** Anything about the computer changed, so what was found there no longer holds. */
  const edit = (change: () => void) => {
    change();
    setTunnel(null);
    setModels([]);
    setModel("");
    setError(null);
  };

  const connect = async () => {
    setError(null);
    setDoing("Opening a private tunnel");
    try {
      const existing = await api.listSSHTunnels();
      const { tunnelId, update } = useOnboarding.getState();
      const mine = existing.find((t) => t.id === tunnelId);
      const taken = new Set(existing.filter((t) => t !== mine).map((t) => t.local_port));
      let localPort = remotePort + 10000 < 65536 ? remotePort + 10000 : 20000;
      while (taken.has(localPort)) localPort += 1;
      const details = {
        name: host.trim(),
        ssh_host: host.trim(),
        ssh_user: user.trim(),
        identity_file: keyFile.trim(),
        proxy_jump: jump.trim(),
        remote_host: "127.0.0.1",
        remote_port: remotePort,
        local_port: localPort,
        auto_connect: true,
      };
      if (mine) await api.stopSSHTunnel(mine.id);
      const saved = mine
        ? await api.updateSSHTunnel(mine.id, details)
        : await api.createSSHTunnel(details);
      update({ tunnelId: saved.id });
      const reached = await reachModels(saved.id, host.trim());
      setTunnel(reached.tunnel);
      setModels(reached.models);
      setModel(reached.models[0]);
    } catch (err) {
      setError(message(err));
    } finally {
      setDoing(null);
    }
  };

  const submit = async () => {
    if (doing || !valid) return;
    if (!tunnel) {
      await connect();
      return;
    }
    setDoing("Saving");
    try {
      await saveAndTest({
        name: `${model} (${host.trim()})`,
        base_url: tunnel.local_url,
        api_key: "",
        model_id: model,
        provider_type: "openai_compat",
        tunnel_id: tunnel.id,
        max_tokens: 8192,
        history_depth: 20,
      });
    } catch (err) {
      setError(message(err));
      setDoing(null);
    }
  };

  return (
    <Step
      title={tunnel ? "Connected" : "Where is the model?"}
      onBack={() => goTo(2)}
      onSubmit={() => void submit()}
      actions={<TestButton disabled={!valid || doing !== null} label={tunnel ? "Test it" : "Connect"} />}
      picture={
        <Path>
          <Place name="Educat" note="On this Mac" />
          <Way label="Private tunnel" locked broken={!tunnel} />
          <Place
            icon={Monitor}
            name={host.trim() || "Your computer"}
            note="Runs the model"
            className="bg-go-soft"
          />
        </Path>
      }
    >
      {tabs}
      <div className="min-h-[230px] flex flex-col gap-3.5">
        <div className="grid grid-cols-[1fr_130px] gap-3">
          <Labeled label="Computer" note="The name or address you use with ssh.">
            <input
              value={host}
              onChange={(e) => edit(() => setHost(e.target.value))}
              placeholder="gpu-box-1"
              spellCheck={false}
              className="field font-mono font-normal"
            />
          </Labeled>
          <Labeled label="Model’s port">
            <input
              inputMode="numeric"
              value={port}
              onChange={(e) => edit(() => setPort(e.target.value))}
              className="field font-mono font-normal"
            />
          </Labeled>
        </div>
        {tunnel ? (
          <Labeled label="Model">
            <select value={model} onChange={(e) => setModel(e.target.value)} className="field font-normal">
              {models.map((id) => (
                <option key={id}>{id}</option>
              ))}
            </select>
          </Labeled>
        ) : (
          <>
            <p className="text-[15px] leading-normal text-ink-muted">
              The tunnel closes when you quit Educat. macOS may ask to use your local network. Say yes.
            </p>
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore(!more)}
              className="btn-icon self-start min-h-10 -ml-2 px-2 flex items-center gap-2 text-[15px] font-semibold"
            >
              User, key file and jump host
              <ChevronDown className={`h-[17px] w-[17px] transition-transform ${more ? "rotate-180" : ""}`} />
            </button>
            {more && (
              <div className="grid grid-cols-3 gap-3">
                <Labeled label="User">
                  <input value={user} onChange={(e) => edit(() => setUser(e.target.value))} className="field font-normal" />
                </Labeled>
                <Labeled label="Key file">
                  <input
                    value={keyFile}
                    onChange={(e) => edit(() => setKeyFile(e.target.value))}
                    placeholder="~/.ssh/id_ed25519"
                    className="field font-normal"
                  />
                </Labeled>
                <Labeled label="Jump host">
                  <input value={jump} onChange={(e) => edit(() => setJump(e.target.value))} className="field font-normal" />
                </Labeled>
              </div>
            )}
          </>
        )}
        {doing && <Waiting>{doing}</Waiting>}
        {error && <Problem>{error}</Problem>}
      </div>
    </Step>
  );
};
