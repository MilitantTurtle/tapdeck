"""TapDeck voice typing engine: Whisper (faster-whisper) in its own process.

dictate.py starts this (`python dictate_worker.py`, or `TapDeck.exe --dictate-worker`) and talks to it with
one JSON object per line on stdin/stdout. It runs apart from TapDeck so that loading the model never slows
the deck, a crash in the GPU libraries can't take TapDeck down with it, and unloading the model is just
ending this process (all its VRAM comes back at once).

  -> {"cmd": "load", "model": "large-v3-turbo", "device": "auto", "root": "<models folder>"}
  <- {"ok": true, "device": "cuda", "model": "large-v3-turbo", "secs": 3.1}
  -> {"cmd": "transcribe", "pcm": "<base64 int16 mono 16 kHz>", "language": "en", "prompt": ""}
  <- {"ok": true, "text": "Hello there.", "secs": 0.8, "language": "en"}
Quits when stdin closes (TapDeck went away) or on {"cmd": "quit"}.
"""
import base64
import glob
import json
import os
import re
import sys
import time

_ELLIPSIS = re.compile(r"(?:\.{2,}|…)+")


def _clean_dots(s):
    """Strip Whisper pause ellipses ('...', '…') while keeping normal single full stops."""
    return _ELLIPSIS.sub("", s)


def _has_word(s):
    return any(ch.isalnum() for ch in s)


def _add_cuda_dlls():
    """The CUDA libraries come as pip packages (nvidia-cublas-cu12, nvidia-cudnn-cu12): put their DLLs on
    the search path before CTranslate2 loads them."""
    roots = []
    try:
        import nvidia
        roots += list(getattr(nvidia, "__path__", []))
    except Exception:
        pass
    if getattr(sys, "frozen", False):
        roots.append(os.path.join(getattr(sys, "_MEIPASS", ""), "nvidia"))
    for root in roots:
        for d in glob.glob(os.path.join(root, "*", "bin")):
            os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
            try:
                os.add_dll_directory(d)
            except Exception:
                pass


def main():
    inp = os.fdopen(0, "rb")  # buffered: readline copes with long recordings (tens of MB per line)
    out = os.fdopen(1, "wb", buffering=0)

    def reply(obj):
        out.write((json.dumps(obj) + "\n").encode("utf-8"))
        out.flush()

    _add_cuda_dlls()
    model, info = None, {}
    while True:
        line = inp.readline()
        if not line:
            return
        if not line.strip():
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            reply({"ok": False, "error": "bad message"})
            continue
        cmd = msg.get("cmd")
        try:
            if cmd == "quit":
                return
            if cmd == "load":
                t0 = time.monotonic()
                from faster_whisper import WhisperModel
                import ctranslate2
                want = msg.get("device") or "auto"
                dev = want
                if want == "auto":
                    dev = "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
                name, root = msg.get("model") or "large-v3-turbo", msg.get("root") or None
                try:
                    model = WhisperModel(name, device=dev, compute_type="float16" if dev == "cuda" else "int8",
                                         download_root=root)
                except Exception as e:
                    if dev != "cuda" or want == "cuda":
                        raise
                    sys.stderr.write("CUDA load failed (%s); using the CPU\n" % e)
                    dev = "cpu"
                    model = WhisperModel(name, device="cpu", compute_type="int8", download_root=root)
                import numpy as np
                # a first pass loads every GPU library now rather than on the first real sentence
                list(model.transcribe(np.zeros(16000, np.float32), language="en", beam_size=1)[0])
                info = {"device": dev, "model": name}
                reply(dict(ok=True, secs=round(time.monotonic() - t0, 2), **info))
            elif cmd == "transcribe":
                if model is None:
                    raise RuntimeError("model not loaded")
                import numpy as np
                t0 = time.monotonic()
                pcm = np.frombuffer(base64.b64decode(msg.get("pcm") or ""), dtype=np.int16)
                audio = pcm.astype(np.float32) / 32768.0
                want_words = bool(msg.get("words"))
                segs, ti = model.transcribe(
                    audio, language=msg.get("language") or None, beam_size=int(msg.get("beam") or 5),
                    vad_filter=True, vad_parameters={"min_silence_duration_ms": 500},
                    condition_on_previous_text=False, initial_prompt=msg.get("prompt") or None,
                    word_timestamps=want_words)
                parts, words = [], []
                for s in segs:
                    # Whisper's well-known habit of hearing "Thank you." in silence
                    if s.no_speech_prob > 0.6 and s.avg_logprob < -1.0:
                        continue
                    t = _clean_dots(s.text).strip()
                    if not _has_word(t):
                        continue
                    parts.append(t)
                    if want_words:
                        for w in (s.words or []):
                            wt = _clean_dots(w.word)
                            if _has_word(wt):
                                words.append([round(w.start, 3), round(w.end, 3), wt])
                out_msg = {"ok": True, "text": " ".join(parts), "secs": round(time.monotonic() - t0, 2),
                           "language": ti.language}
                if want_words:
                    out_msg["words"] = words
                reply(out_msg)
            else:
                reply({"ok": False, "error": "unknown command %r" % cmd})
        except Exception as e:
            reply({"ok": False, "error": "%s: %s" % (type(e).__name__, e)})


if __name__ == "__main__":
    main()
