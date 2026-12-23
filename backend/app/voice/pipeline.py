from __future__ import annotations

import asyncio
import base64
import importlib.util
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path
from typing import Any

from app.editor.live_context import parse_editor_directives
from app.models.schemas import VoiceEngineInfo, VoiceSettings, VoiceSettingsUpdate, VoiceStatus
from app.providers.base import resolve_binary, subprocess_extra_kwargs

VALID_STT_ENGINES: tuple[str, ...] = ("mlx_whisper", "faster_whisper", "browser")
VALID_TTS_ENGINES: tuple[str, ...] = ("kokoro", "piper", "macos_say", "browser")

_MIME_TO_SUFFIX: dict[str, str] = {
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/webm": ".webm",
    "audio/ogg": ".ogg",
    "audio/mp4": ".m4a",
    "audio/m4a": ".m4a",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/flac": ".flac",
}

_SENTENCE_BOUNDARY_RE = re.compile(r"(?<=[.!?])[ \t]+|\r?\n+")
_MARKDOWN_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_CODE_FENCE_RE = re.compile(r"```[a-zA-Z0-9_+-]*")

_current_settings: VoiceSettings | None = None
_faster_whisper_model: Any | None = None


def _has_python_module(module_name: str) -> bool:
    try:
        return importlib.util.find_spec(module_name) is not None
    except (ImportError, ValueError):
        return False


def _find_binary(name: str) -> str | None:
    return shutil.which(name) or resolve_binary(name)


def detect_stt_engines() -> list[VoiceEngineInfo]:
    """Detect installed local STT engines plus browser fallback (non-blocking)."""
    mlx_ok = _has_python_module("mlx_whisper")
    faster_ok = _has_python_module("faster_whisper")

    return [
        VoiceEngineInfo(
            id="mlx_whisper",
            name="MLX Whisper (Apple Silicon)",
            available=mlx_ok,
            notes=(
                "Apple Silicon Metal GPU Whisper ready."
                if mlx_ok
                else "Apple Silicon Metal GPU Whisper (install with: pip install mlx-whisper)"
            ),
        ),
        VoiceEngineInfo(
            id="faster_whisper",
            name="Faster Whisper (Local)",
            available=faster_ok,
            notes=(
                "Local CTranslate2 Whisper ready."
                if faster_ok
                else "CPU/Cross-platform Whisper (install with: pip install faster-whisper)"
            ),
        ),
        VoiceEngineInfo(
            id="browser",
            name="Browser Speech Recognition",
            available=True,
            notes="Chromium Web Speech API / client transcript fallback",
        ),
    ]


def detect_tts_engines() -> list[VoiceEngineInfo]:
    """Detect installed local TTS engines plus macOS native say and browser fallback."""
    kokoro_ok = _has_python_module("kokoro") or (_find_binary("kokoro-tts") is not None)
    piper_ok = _find_binary("piper") is not None
    macos_say_ok = sys.platform == "darwin" and shutil.which("say") is not None

    return [
        VoiceEngineInfo(
            id="kokoro",
            name="Kokoro Neural TTS",
            available=kokoro_ok,
            notes=(
                "Local Kokoro neural TTS ready."
                if kokoro_ok
                else "Local neural TTS (install kokoro or kokoro-tts CLI)"
            ),
        ),
        VoiceEngineInfo(
            id="piper",
            name="Piper Neural TTS",
            available=piper_ok,
            notes=(
                "Local Piper ONNX neural TTS ready."
                if piper_ok
                else "Local fast neural TTS CLI (install piper)"
            ),
        ),
        VoiceEngineInfo(
            id="macos_say",
            name="macOS Native Speech (say)",
            available=macos_say_ok,
            notes=(
                "Built-in macOS speech synthesis ready (zero extra dependencies)."
                if macos_say_ok
                else "Available on macOS via native /usr/bin/say"
            ),
        ),
        VoiceEngineInfo(
            id="browser",
            name="Browser Speech Synthesis",
            available=True,
            notes="Browser Web Speech synthesis fallback",
        ),
    ]


def build_default_voice_settings(
    stt_engines: list[VoiceEngineInfo] | None = None,
    tts_engines: list[VoiceEngineInfo] | None = None,
) -> VoiceSettings:
    """Pick the best locally available STT and TTS engines automatically."""
    stt_list = stt_engines if stt_engines is not None else detect_stt_engines()
    tts_list = tts_engines if tts_engines is not None else detect_tts_engines()

    stt_avail = {e.id: e.available for e in stt_list}
    tts_avail = {e.id: e.available for e in tts_list}

    default_stt = "browser"
    for candidate in VALID_STT_ENGINES:
        if stt_avail.get(candidate):
            default_stt = candidate
            break

    default_tts = "browser"
    for candidate in VALID_TTS_ENGINES:
        if tts_avail.get(candidate):
            default_tts = candidate
            break

    return VoiceSettings(
        stt_engine=default_stt,
        tts_engine=default_tts,
        tts_voice="Samantha",
        vad_enabled=False,
        auto_speak=True,
        speech_rate=1.0,
    )


def get_voice_settings() -> VoiceSettings:
    global _current_settings
    if _current_settings is None:
        _current_settings = build_default_voice_settings()
    return _current_settings.model_copy()


def reset_voice_settings() -> None:
    global _current_settings
    _current_settings = None


def update_voice_settings(update: VoiceSettingsUpdate) -> VoiceSettings:
    global _current_settings
    current = get_voice_settings()
    data = current.model_dump()

    if update.stt_engine is not None:
        stt = update.stt_engine.strip().lower()
        if stt not in VALID_STT_ENGINES:
            raise ValueError(
                f"Unsupported stt_engine '{stt}'. Choose from: {', '.join(VALID_STT_ENGINES)}"
            )
        data["stt_engine"] = stt

    if update.tts_engine is not None:
        tts = update.tts_engine.strip().lower()
        if tts not in VALID_TTS_ENGINES:
            raise ValueError(
                f"Unsupported tts_engine '{tts}'. Choose from: {', '.join(VALID_TTS_ENGINES)}"
            )
        data["tts_engine"] = tts

    if update.tts_voice is not None:
        voice = update.tts_voice.strip()
        if voice:
            data["tts_voice"] = voice

    if update.vad_enabled is not None:
        data["vad_enabled"] = bool(update.vad_enabled)

    if update.auto_speak is not None:
        data["auto_speak"] = bool(update.auto_speak)

    if update.speech_rate is not None:
        data["speech_rate"] = float(update.speech_rate)

    _current_settings = VoiceSettings(**data)
    return _current_settings.model_copy()


def get_voice_status() -> VoiceStatus:
    stt_engines = detect_stt_engines()
    tts_engines = detect_tts_engines()
    settings = get_voice_settings()
    return VoiceStatus(
        stt_engines=stt_engines,
        tts_engines=tts_engines,
        settings=settings,
    )


# ---------------------------------------------------------------------------
# STT Transcription
# ---------------------------------------------------------------------------


def _suffix_for_mime(mime_type: str) -> str:
    base = (mime_type or "audio/webm").split(";", 1)[0].strip().lower()
    return _MIME_TO_SUFFIX.get(base, ".webm")


def _transcribe_mlx_whisper_sync(audio_path: str) -> str:
    import mlx_whisper  # type: ignore[import-not-found]

    model_repo = os.getenv(
        "HARNESS_MLX_WHISPER_MODEL", "mlx-community/whisper-base-mlx"
    )
    result = mlx_whisper.transcribe(audio_path, path_or_hf_repo=model_repo)
    if isinstance(result, dict):
        return str(result.get("text") or "").strip()
    return str(result or "").strip()


def _transcribe_faster_whisper_sync(audio_path: str) -> str:
    global _faster_whisper_model
    from faster_whisper import WhisperModel  # type: ignore[import-not-found]

    if _faster_whisper_model is None:
        model_size = os.getenv("HARNESS_FASTER_WHISPER_MODEL", "base")
        _faster_whisper_model = WhisperModel(
            model_size, device="auto", compute_type="int8"
        )
    segments, _info = _faster_whisper_model.transcribe(audio_path)
    return " ".join(str(seg.text).strip() for seg in segments if getattr(seg, "text", "")).strip()


async def transcribe_audio(
    audio_bytes: bytes,
    mime_type: str = "audio/webm",
    settings: VoiceSettings | None = None,
) -> str:
    """Transcribe recorded audio using the configured local Whisper engine if installed.

    Returns ``""`` gracefully when audio is empty, ``browser`` mode is selected,
    or local Whisper dependencies/weights are unavailable so the client transcript
    fallback can supply the text cleanly.
    """
    if not audio_bytes:
        return ""

    cfg = settings or get_voice_settings()
    engine = cfg.stt_engine

    if engine == "browser":
        return ""

    if engine == "mlx_whisper" and not _has_python_module("mlx_whisper"):
        return ""
    if engine == "faster_whisper" and not _has_python_module("faster_whisper"):
        return ""

    suffix = _suffix_for_mime(mime_type)
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            prefix="harness_stt_", suffix=suffix, delete=False
        ) as handle:
            handle.write(audio_bytes)
            tmp_path = handle.name

        if engine == "mlx_whisper":
            return await asyncio.to_thread(_transcribe_mlx_whisper_sync, tmp_path)
        if engine == "faster_whisper":
            return await asyncio.to_thread(_transcribe_faster_whisper_sync, tmp_path)
        return ""
    except asyncio.CancelledError:
        raise
    except Exception:
        return ""
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


# ---------------------------------------------------------------------------
# Streaming Directive Stripping & Sentence Splitting
# ---------------------------------------------------------------------------


def _split_incomplete_directive_tail(text: str) -> tuple[str, str]:
    """Split ``text`` into ``(safe_prefix, held_tail)`` if an unclosed ``[[...`` sits at the end."""
    if not text:
        return "", ""

    last_open = text.rfind("[[")
    if last_open != -1 and text.find("]]", last_open + 2) == -1:
        return text[:last_open], text[last_open:]

    if text.endswith("["):
        return text[:-1], "["

    return text, ""


def _strip_directives_preserving_edges(text: str) -> tuple[str, list[dict[str, Any]]]:
    """Strip editor directives via ``parse_editor_directives`` while keeping chunk edge whitespace."""
    if not text:
        return "", []

    clean_text, directives = parse_editor_directives(text)
    if not directives:
        return text, []

    if not clean_text:
        return "", directives

    leading_ws_match = re.match(r"^[ \t\r\n]+", text)
    trailing_ws_match = re.search(r"[ \t\r\n]+$", text)
    leading = leading_ws_match.group(0) if leading_ws_match else ""
    trailing = trailing_ws_match.group(0) if trailing_ws_match else ""

    # Avoid duplicating newlines/spaces already present on clean_text
    result = clean_text
    if leading and not result.startswith((" ", "\t", "\n", "\r")):
        result = (" " if "\n" not in leading else "\n") + result
    if trailing and not result.endswith((" ", "\t", "\n", "\r")):
        result = result + ("\n" if "\n" in trailing else " ")
    return result, directives


def extract_stream_chunk(raw_buffer: str) -> tuple[str, str, list[dict[str, Any]]]:
    """Process a streaming text buffer safely across chunk-split editor directives.

    Returns ``(clean_delta, pending_raw, directives)`` where ``pending_raw`` holds
    any incomplete ``[[...`` opener until subsequent chunks arrive.
    """
    ready, pending_raw = _split_incomplete_directive_tail(raw_buffer)
    if not ready:
        return "", pending_raw, []

    clean_delta, directives = _strip_directives_preserving_edges(ready)
    return clean_delta, pending_raw, directives


def split_complete_sentences(buffer: str) -> tuple[list[str], str]:
    """Split streaming text on sentence boundaries (``. ``, ``! ``, ``? ``, ``\\n``).

    Strips complete Monaco editor directives before emitting sentences and holds any
    incomplete ``[[...`` tag in the returned remainder so TTS never reads directive
    syntax aloud.
    """
    if not buffer:
        return [], ""

    processable, held_tail = _split_incomplete_directive_tail(buffer)
    if not processable:
        return [], held_tail

    cleaned_prefix, _directives = _strip_directives_preserving_edges(processable)
    if not cleaned_prefix:
        return [], held_tail

    parts = _SENTENCE_BOUNDARY_RE.split(cleaned_prefix)
    if len(parts) <= 1:
        return [], cleaned_prefix + held_tail

    complete: list[str] = []
    for raw_sentence in parts[:-1]:
        candidate = raw_sentence.strip()
        if candidate:
            complete.append(candidate)

    remainder = parts[-1] + held_tail
    return complete, remainder


def sanitize_for_speech(text: str) -> str:
    """Ensure text sent to TTS contains no editor directives or noisy markdown markup."""
    if not text:
        return ""
    stripped, _ = parse_editor_directives(text)
    cleaned = _MARKDOWN_LINK_RE.sub(r"\1", stripped)
    cleaned = _CODE_FENCE_RE.sub("", cleaned)
    cleaned = re.sub(r"(?m)^\s*#{1,6}\s+", "", cleaned)
    cleaned = re.sub(r"(?m)^\s*[-*+]\s+", "", cleaned)
    cleaned = cleaned.replace("**", "").replace("__", "").replace("`", "")
    cleaned = re.sub(r"(?<!\w)\*([^*]+)\*(?!\w)", r"\1", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


# ---------------------------------------------------------------------------
# TTS Synthesis
# ---------------------------------------------------------------------------


async def _run_subprocess_cancellable(
    argv: list[str],
    *,
    stdin_bytes: bytes | None = None,
    timeout: float = 15.0,
) -> tuple[int, bytes, bytes]:
    proc = await asyncio.create_subprocess_exec(
        *argv,
        stdin=asyncio.subprocess.PIPE if stdin_bytes is not None else asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        **subprocess_extra_kwargs(),
    )
    try:
        stdout, stderr = await asyncio.wait_for(
            proc.communicate(input=stdin_bytes), timeout=timeout
        )
        return int(proc.returncode or 0), stdout, stderr
    except asyncio.CancelledError:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
        try:
            await proc.wait()
        except Exception:
            pass
        raise
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
        try:
            await proc.wait()
        except Exception:
            pass
        return 124, b"", b"TTS subprocess timed out"


async def _synthesize_macos_say(text: str, settings: VoiceSettings) -> tuple[str, str]:
    if sys.platform != "darwin":
        return "text_only", ""

    say_bin = shutil.which("say")
    afconvert_bin = shutil.which("afconvert")
    if not say_bin or not afconvert_bin:
        return "text_only", ""

    wpm = max(90, min(360, int(round(185 * settings.speech_rate))))
    voice = (settings.tts_voice or "").strip()
    tmpdir = tempfile.mkdtemp(prefix="harness_say_")
    aiff_path = os.path.join(tmpdir, "utterance.aiff")
    wav_path = os.path.join(tmpdir, "utterance.wav")

    try:
        argv = [say_bin]
        if voice:
            argv.extend(["-v", voice])
        argv.extend(["-r", str(wpm), "-o", aiff_path, "--", text])

        rc, _out, _err = await _run_subprocess_cancellable(argv)
        if rc != 0 and voice:
            # Retry once with macOS default voice if configured voice is not installed
            fallback_argv = [say_bin, "-r", str(wpm), "-o", aiff_path, "--", text]
            rc, _out, _err = await _run_subprocess_cancellable(fallback_argv)

        if rc != 0 or not os.path.isfile(aiff_path):
            return "text_only", ""

        conv_argv = [
            afconvert_bin,
            "-f",
            "WAVE",
            "-d",
            "LEI16@22050",
            aiff_path,
            wav_path,
        ]
        rc2, _out2, _err2 = await _run_subprocess_cancellable(conv_argv)
        if rc2 != 0 or not os.path.isfile(wav_path):
            return "text_only", ""

        wav_bytes = Path(wav_path).read_bytes()
        if not wav_bytes:
            return "text_only", ""
        return "wav", base64.b64encode(wav_bytes).decode("ascii")
    except asyncio.CancelledError:
        raise
    except Exception:
        return "text_only", ""
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


async def _synthesize_piper(text: str, settings: VoiceSettings) -> tuple[str, str]:
    piper_bin = _find_binary("piper")
    if not piper_bin:
        return "text_only", ""

    tmpdir = tempfile.mkdtemp(prefix="harness_piper_")
    wav_path = os.path.join(tmpdir, "utterance.wav")
    try:
        argv = [piper_bin, "--output_file", wav_path]
        voice_candidate = (settings.tts_voice or "").strip()
        if voice_candidate and (
            voice_candidate.endswith(".onnx") or os.path.isfile(voice_candidate)
        ):
            argv.extend(["--model", voice_candidate])

        rc, _out, _err = await _run_subprocess_cancellable(
            argv, stdin_bytes=(text + "\n").encode("utf-8")
        )
        if rc != 0 or not os.path.isfile(wav_path):
            return "text_only", ""

        wav_bytes = Path(wav_path).read_bytes()
        if not wav_bytes:
            return "text_only", ""
        return "wav", base64.b64encode(wav_bytes).decode("ascii")
    except asyncio.CancelledError:
        raise
    except Exception:
        return "text_only", ""
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


async def _synthesize_kokoro(text: str, settings: VoiceSettings) -> tuple[str, str]:
    kokoro_bin = _find_binary("kokoro-tts")
    if not kokoro_bin:
        return "text_only", ""

    tmpdir = tempfile.mkdtemp(prefix="harness_kokoro_")
    in_path = os.path.join(tmpdir, "utterance.txt")
    wav_path = os.path.join(tmpdir, "utterance.wav")
    try:
        Path(in_path).write_text(text, encoding="utf-8")
        argv = [kokoro_bin, in_path, wav_path, "--speed", str(settings.speech_rate)]
        rc, _out, _err = await _run_subprocess_cancellable(argv)
        if rc != 0 or not os.path.isfile(wav_path):
            return "text_only", ""
        wav_bytes = Path(wav_path).read_bytes()
        if not wav_bytes:
            return "text_only", ""
        return "wav", base64.b64encode(wav_bytes).decode("ascii")
    except asyncio.CancelledError:
        raise
    except Exception:
        return "text_only", ""
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


async def synthesize_sentence(
    text: str,
    settings: VoiceSettings | None = None,
) -> tuple[str, str]:
    """Synthesize a single spoken sentence into ``(format, audio_base64)``.

    Returns ``("wav", base64_wav)`` for local audio engines (``macos_say``,
    ``piper``, ``kokoro``), or ``("text_only", "")`` for ``browser`` mode,
    when ``auto_speak`` is disabled, when ``HARNESS_VOICE_FAST_TTS=1`` is set,
    or if local synthesis gracefully falls back.
    """
    cfg = settings or get_voice_settings()
    spoken = sanitize_for_speech(text)
    if not spoken or not cfg.auto_speak or cfg.tts_engine == "browser":
        return "text_only", ""

    if os.getenv("HARNESS_VOICE_FAST_TTS", "").strip().lower() in ("1", "true", "yes"):
        return "text_only", ""

    if cfg.tts_engine == "macos_say":
        return await _synthesize_macos_say(spoken, cfg)
    if cfg.tts_engine == "piper":
        return await _synthesize_piper(spoken, cfg)
    if cfg.tts_engine == "kokoro":
        return await _synthesize_kokoro(spoken, cfg)
    return "text_only", ""


# ---------------------------------------------------------------------------
# Spoken Coaching System Prompt
# ---------------------------------------------------------------------------


def build_spoken_coaching_prompt(
    base_prompt: str,
    editor_context_str: str = "",
) -> str:
    """Augment a tutor system prompt with concise, low-latency spoken coaching instructions."""
    parts = [base_prompt.strip()] if base_prompt and base_prompt.strip() else []

    if editor_context_str and editor_context_str.strip():
        if editor_context_str.strip() not in base_prompt:
            parts.append(editor_context_str.strip())

    parts.append(
        "\n".join(
            [
                "=== SPOKEN COACHING MODE ===",
                "You are coaching the learner aloud in real-time voice mode.",
                "- Reply in 2 to 4 concise, natural spoken sentences optimized for low-latency text-to-speech.",
                "- Avoid markdown tables, long bulleted lists, headings, or reciting raw code syntax character-by-character.",
                "- Sound like a sharp pair-programmer talking beside the learner: state the key insight or guiding question clearly.",
                "- When referencing specific lines in the active Monaco editor, emit visual directives so the editor points while you speak:",
                "    [[HIGHLIGHT:<start>-<end>:info:<Short reason>]]",
                "    [[REVEAL:<line>]]",
                "  Directives are stripped automatically before speech synthesis and executed live in the editor.",
                "=== END SPOKEN COACHING MODE ===",
            ]
        )
    )
    return "\n\n".join(parts)
