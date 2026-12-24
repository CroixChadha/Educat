# Connecting Models to Educat

A checklist for connecting a model (on your own GPU machine or anywhere else) to Educat.

The host names, addresses and model names below are made-up examples. Replace them with your own.

---

## The idea in one picture

```
 Mac                                              GPU machine
┌───────────────────────────┐                    ┌────────────────────────────┐
│ Educat backend            │                    │ model server               │
│  calls  127.0.0.1:18004 ──┼── SSH tunnel ─────►│  listening on 127.0.0.1:8004│
│  (an "endpoint")          │  (port forwarding) │  (llama-server / vLLM /    │
└───────────────────────────┘                    │   Ollama)                  │
                                                 └────────────────────────────┘
```

Every connection has three parts:

1. **A model server on the GPU machine.** A program that loads the model and answers HTTP
   requests in the "OpenAI-compatible" format (`/v1/models`, `/v1/chat/completions`).
   llama-server, vLLM and Ollama all speak it.
2. **An SSH tunnel.** The model servers only listen on the GPU machine's own `127.0.0.1`
   (nothing else on the network can reach them, which is safer). A tunnel makes a port on the Mac,
   such as `18004`, act like that port on the GPU machine. Educat starts and stops tunnels itself.
3. **A model endpoint in Educat.** This tells Educat "this URL plus this model name is a
   provider". The endpoint then shows up in the provider picker and in task routing.

---

## Example setup

| Model | Runs on | Server | Port on the GPU machine | Tunnel goes through | Mac URL |
|---|---|---|---|---|---|
| `my-coder-model` | GPU machine 1 | llama-server | `127.0.0.1:8004` | `gpu-box-1` | `http://127.0.0.1:18004/v1` |
| `my-vision-model` | GPU machine 2 | vLLM (Docker) | `192.168.1.50:8000` | `gpu-box-1` (then the local network to machine 2) | `http://127.0.0.1:18000/v1` |

Turn on **auto-connect** for a tunnel if you want it to come up when Educat starts.
Choose which model does what in **Settings → Models & Connections → Task Model Routing**.

### Two tips

- **On macOS, a direct connection to a machine on your own network can fail** with `No route to host`,
  because macOS blocks the Electron app from local addresses until you grant it Local Network permission.
  Grant it, or tunnel through an SSH host that is reachable another way (such as a VPN).
- **Use local port = 10000 + the remote port** (8004 → 18004, 8000 → 18000). That way you never
  have to guess which tunnel is which, and you avoid clashing with ports already in use on the Mac.

---

## Checklist: connecting a new model

### Step 1. See what is already running on the GPU machine

```bash
ssh gpu-box-1 'ss -ltn | grep LISTEN; ps aux | grep -E "llama-server|vllm|ollama" | grep -v grep | cut -c1-200'
```

If you use Docker:

```bash
ssh gpu-box-1 'docker ps'
```

```bash
ssh gpu-box-1 'free -g'
```

Check memory before you load anything. Loading a second large model next to one that is already running
can fail or slow everything down. Stop the old server first, or pick a smaller model.

### Step 2. Start a model server

Pick a port that is not in use (check Step 1). Bind to `127.0.0.1` so only the tunnel can reach it.

**llama.cpp (GGUF files):**

```bash
ssh gpu-box-1 'nohup ~/llama.cpp/build/bin/llama-server -m ~/models/<folder>/<file>.gguf --alias <short-name> -ngl 99 -c 32768 --jinja --host 127.0.0.1 --port 8005 > ~/llama-8005.log 2>&1 &'
```

- `--alias` is the model name Educat will use. Keep it short.
- `-ngl 99` puts all layers on the GPU. `-c` is the context length.
- For a model split into several files (`...-00001-of-00004.gguf`), point `-m` at the `00001` file.

**vLLM (Docker):** start a container with `--served-model-name <short-name>` and `--port <port>`.
Use `--restart unless-stopped` if you want it to come back after a reboot.

**Ollama (port `11434`):** Ollama loads a model the first time it is asked for it, so no start step is
needed. Its OpenAI-compatible URL is `/v1` on port 11434. Mind memory (see Step 1).

Check that it answers (on the GPU machine):

```bash
ssh gpu-box-1 'curl -s 127.0.0.1:8005/v1/models'
```

Large models can take minutes to load. Until then you get "connection refused" or a 503 error.

### Step 3. Add an SSH tunnel in Educat

**In the app:** Settings → Models & Connections → Remote SSH Tunnels → **+ Add SSH Tunnel**

| Field | Value |
|---|---|
| SSH Host | `gpu-box-1` (a host name, IP address, or alias from your `~/.ssh/config`) |
| User / Key / ProxyJump | leave empty if your SSH config already sets them |
| Remote host | `127.0.0.1` for a server on the SSH host itself, or the address of another machine it can reach |
| Remote port | the server's port (e.g. `8005`) |
| Local port | 10000 + remote port (e.g. `18005`) |
| Auto-connect | on |

Then click **Connect**.

<details>
<summary>Same thing from the terminal (the backend must be running)</summary>

```bash
curl -s -X POST 127.0.0.1:8420/api/settings/tunnels -H 'Content-Type: application/json' -d '{"name":"GPU box · my model","ssh_host":"gpu-box-1","remote_host":"127.0.0.1","remote_port":8005,"local_port":18005,"auto_connect":true}'
```

Copy the `id` from the reply, then:

```bash
curl -s -X POST 127.0.0.1:8420/api/settings/tunnels/<tunnel-id>/start
```
</details>

### Step 4. Add the model endpoint

On the tunnel card click **Create Model Endpoint**, or **+ Add Model Endpoint**, then:

| Field | Value |
|---|---|
| Name | something readable, e.g. `My model (GPU box)` |
| Base URL | `http://127.0.0.1:18005/v1` (the **local** port) |
| Provider type | `llama.cpp`, `vLLM` or `Ollama` (just a label) |
| Model ID | **exactly** the `id` from `/v1/models` (the `--alias` or `--served-model-name`) |
| Link to tunnel | the tunnel from Step 3 |

Click **Fetch Models & Test Connection**. You should see your model's name and a latency.

Two more fields:

| Field | What it does |
|---|---|
| **Supports Images** | Turn on for vision models. Images you paste into the tutor chat are only sent to models with this on; for any other model the chat offers to switch. |
| **History Depth** | How many past messages the tutor sees each turn (default 6). Local models have no usage cost, so 20 or more is reasonable. The **High context** toggle in the chat sends the whole session, your notes and the lab files instead. |

<details>
<summary>Terminal version</summary>

```bash
curl -s -X POST 127.0.0.1:8420/api/settings/endpoints -H 'Content-Type: application/json' -d '{"name":"My model (GPU box)","base_url":"http://127.0.0.1:18005/v1","model_id":"<short-name>","provider_type":"llamacpp","tunnel_id":"<tunnel-id>","temperature":0.3,"max_tokens":8192}'
```

```bash
curl -s -X POST 127.0.0.1:8420/api/settings/endpoints/<endpoint-id>/test
```
</details>

### Step 5. Use it

- Pick it in the model menu at the top right, or
- Route tasks to it: **Settings → Models & Connections → Task Model Routing** (Roadmap, Tutor, Review, Voice).

---

## Task selection

The model menu has a **Use task settings** option. Use it to clear a session override and return to your configured tutor, roadmap, review and voice routes. The lab writer has its own picker. A disabled or deleted selection stays unavailable until you replace it or clear the corresponding setting. To practice offline, choose `mock` explicitly. An unavailable model cannot silently grade a check.

## Common changes

**Swap the model on a server that already exists.** A plain llama-server holds one model. Stop it (`kill <pid>`),
start it again with the new `-m` and `--alias` on the **same port**, then edit the endpoint's
**Model ID** to the new alias. The tunnel stays as it is.

**Use a cloud model** (an API such as OpenRouter or Together, or anything else OpenAI-compatible):
skip the tunnel. Add an endpoint with the provider's Base URL, your API key and its model name. On a Mac the key is kept in the Keychain.

**Ollama over a tunnel:** tunnel remote port `11434` → local `21434`, then one endpoint per model with
Base URL `http://127.0.0.1:21434/v1` and the model's name in Ollama as the Model ID.

---

## After the GPU machine reboots

Auto-connect tunnels come back with Educat, but **a model server you started by hand does not**.
Run your Step 2 command again, or `docker start <container>` for a Docker server.

---

## Troubleshooting

| What you see | What it means | Fix |
|---|---|---|
| Tunnel: `No route to host` | macOS Local Network privacy is blocking the Electron app from the LAN | Allow "Electron" under System Settings → Privacy & Security → Local Network, or tunnel through a host that is reachable another way |
| Tunnel: `Connection timed out during banner exchange` / `UNKNOWN port 65535` | The SSH proxy or VPN was slow to start | Click Connect again. Make sure your VPN or proxy app is running |
| Tunnel: `Address already in use` / forward failed | Something on the Mac already uses that local port | `lsof -nP -iTCP:<port> -sTCP:LISTEN`, then pick another local port |
| Endpoint test: `ConnectError ... connection refused` but tunnel is connected | The model server on the GPU machine is not running (or is on another port) | Step 1, then Step 2 |
| Endpoint test: `ReadTimeout` or HTTP 503 | The model is still loading | Wait and test again. Watch the server's log on the GPU machine |
| Chat error: `model ... does not exist` / 404 | The Model ID does not match the server's name | Run `curl 127.0.0.1:<local-port>/v1/models` on the Mac and copy the `id` exactly |
| Chat says the model "can't read images" | The endpoint's **Supports Images** switch is off | Turn it on in Settings, but only if the model really is a vision model; a text-only model returns an error or ignores the image |
| Reply takes minutes to start with **High context** on | The model is reading a very large prompt (the chat shows the estimated tokens) | Turn High context off, or lower History Depth |
| Replies cut off mid-sentence, or "The reply was cut off at this model's limit" | `max_tokens` is too low (reasoning models use some of it to think) | Raise Max tokens on the endpoint (4,096 or more for models that think first) |
| Endpoint test shows `Connection failed:` with nothing after it | The backend is running older code | Quit the app fully (menu bar → Quit) and open it again |
| Very slow, or the GPU machine stops responding | Out of memory: two big models loaded | `free -g`, then stop the server you don't need |

Quick health check from the Mac:

```bash
curl -s 127.0.0.1:8420/api/settings/tunnels | python3 -m json.tool | grep -E '"name"|"status"|"last_error"'
```
