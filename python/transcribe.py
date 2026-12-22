"""Local Whisper transcription via faster-whisper. Called by the Premiere panel."""
import argparse
import json
import sys


def emit(obj):
    print(json.dumps(obj), flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("jobs_json")  # JSON list of {"audio": path, "out": path}
    ap.add_argument("--model", default="large-v3-turbo")
    ap.add_argument("--language", default="auto")   # auto | id | en
    ap.add_argument("--device", default="auto")     # auto | cuda | cpu
    ap.add_argument("--words", action="store_true")
    ap.add_argument("--vad", action="store_true")
    args = ap.parse_args()

    try:
        from faster_whisper import WhisperModel
    except ImportError:
        emit({"type": "error", "message": "faster-whisper is not installed for this Python. Run: pip install faster-whisper"})
        sys.exit(2)

    with open(args.jobs_json, "r", encoding="utf-8") as f:
        jobs = json.load(f)

    lang = None if args.language == "auto" else args.language

    def transcribe_one(model, job, idx):
        segments, info = model.transcribe(
            job["audio"],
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
                item["words"] = [{"w": w.word.strip(), "s": w.start, "e": w.end} for w in seg.words if w.word.strip()]
            out.append(item)
            emit({"type": "progress", "index": idx, "pct": min(99, int(100 * seg.end / dur)) if dur else 0})
        with open(job["out"], "w", encoding="utf-8") as f:
            json.dump({"language": info.language, "segments": out}, f, ensure_ascii=False)
        return info

    attempts = []
    if args.device in ("auto", "cuda"):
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
