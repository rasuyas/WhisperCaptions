"""Local Whisper transcription via faster-whisper. Called by the Premiere panel."""
import argparse
import json
import sys
import wave


def emit(obj):
    print(json.dumps(obj), flush=True)


NO_SPACE_LANGS = {"zh", "ja", "th", "lo", "my", "yue"}    # same set as faster-whisper's tokenizer


def join_pieces(words, language):
    """A piece without a leading space continues the previous word ("3" + ".5"), except in
    languages written without spaces, where only Latin letters and digits are joined ("Pre" + "miere")."""
    out = []
    for w in words:
        text = w.word.strip()
        if not text:
            continue
        if out and not w.word[0].isspace() and (language not in NO_SPACE_LANGS or (out[-1]["w"][-1] + text[0]).isascii()):
            out[-1]["w"] += text
            out[-1]["e"] = w.end
        else:
            out.append({"w": text, "s": w.start, "e": w.end})
    return out


def read_wav(path):
    """Read the panel's 16 kHz mono 16-bit WAV directly: faster-whisper 1.2.1's own reader breaks on PyAV 19."""
    import numpy as np      # comes with faster-whisper
    with wave.open(path, "rb") as f:
        if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (16000, 1, 2):
            raise ValueError("Expected 16 kHz mono 16-bit WAV: " + path)
        return np.frombuffer(f.readframes(f.getnframes()), np.int16).astype(np.float32) / 32768


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("jobs_json")  # JSON list of {"audio": path, "out": path}
    ap.add_argument("--model", default="large-v3-turbo")
    ap.add_argument("--language", default="auto")   # auto | id | en | ja | ms
    ap.add_argument("--device", default="auto")     # auto | cuda | cpu
    ap.add_argument("--words", action="store_true")
    ap.add_argument("--vad", action="store_true")
    args = ap.parse_args()

    try:
        from faster_whisper import WhisperModel
    except ImportError as e:     # also raised when it is installed but one of its libraries does not load
        fix = "Run install.command again" if sys.platform == "darwin" else 'Run: "%s" -m pip install faster-whisper' % sys.executable
        emit({"type": "error", "message": "The panel's Python could not load faster-whisper.\nPython: %s\nReason: %s\n"
              "%s, or choose the Python that has it with the gear button." % (sys.executable, e, fix)})
        sys.exit(2)

    with open(args.jobs_json, "r", encoding="utf-8") as f:
        jobs = json.load(f)

    lang = None if args.language == "auto" else args.language

    def transcribe_one(model, job, idx):
        segments, info = model.transcribe(
            read_wav(job["audio"]),
            language=lang,
            word_timestamps=args.words,
            vad_filter=args.vad,
            beam_size=5,
            condition_on_previous_text=False,
        )
        dur = info.duration or 0
        out = []
        for seg in segments:
            item = {"start": seg.start, "end": seg.end, "text": seg.text.strip()}
            if args.words and seg.words:
                item["words"] = join_pieces(seg.words, info.language)
            out.append(item)
            emit({"type": "progress", "index": idx, "pct": min(99, int(100 * seg.end / dur)) if dur else 0})
        with open(job["out"], "w", encoding="utf-8") as f:
            json.dump({"language": info.language, "segments": out}, f, ensure_ascii=False)
        return info

    attempts = []
    if args.device == "cuda" or (args.device == "auto" and sys.platform != "darwin"):   # no CUDA on macOS
        attempts.append(("cuda", "float16"))
    if args.device in ("auto", "cpu"):
        attempts.append(("cpu", "int8"))

    done = 0
    last_err = None
    for device, ctype in attempts:
        try:
            emit({"type": "status", "message": "Loading model on " + device})
            model = WhisperModel(args.model, device=device, compute_type=ctype)
            while done < len(jobs):
                info = transcribe_one(model, jobs[done], done)
                emit({"type": "clip_done", "index": done, "language": info.language, "device": device})
                done += 1
            emit({"type": "done", "device": device, "count": len(jobs)})
            return
        except Exception as e:  # GPU libs missing, out of memory, bad model path...
            last_err = e
            emit({"type": "status", "message": "%s failed: %s" % (device, e)})

    emit({"type": "error", "message": str(last_err)})
    sys.exit(1)


if __name__ == "__main__":
    main()
