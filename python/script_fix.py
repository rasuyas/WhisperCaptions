"""Fix typos / mis-heard words in a Whisper transcript using the original script.

Usage:  python script_fix.py in.json out.json
  in.json : {"segments":[{"start","end","text","words":[{"w","s","e"}]}], "script":"...", "mode":"careful|normal|loose"}
  out.json: {"segments":[...same shape, corrected...], "fixes":[{"segment":1,"from":"...","to":"..."}]}

Rules (all word-level, the transcript's timing is kept):
  * typo        a word that looks like the script's word is replaced        ("thnik" -> "think")
  * split/merge "Can not" <-> "Cannot", "disini" -> "di sini"
  * mis-heard   (normal/loose) a word that looks nothing like the script word but sits between
                words that already match is replaced              ("video itu" -> "pintu itu",
                                                                   "lecet dari" -> "Legendary")
Japanese has no spaces, so there every character counts as a word and only the mis-heard rule applies.
Extra spoken words that the script does not contain are never deleted. Text that has no matching
script text around it is never touched.
"""
import json
import re
import sys
import unicodedata
from difflib import SequenceMatcher

THRESHOLD = {"careful": 0.85, "normal": 0.7, "loose": 0.6}
SHORT_WORD = 4          # words shorter than this need a closer match (ratio >= 0.8)
WIDE = r"[\u3001-\u30ff\u3400-\u9fff\uff00-\uffef]"      # kana, kanji, full-width forms (same as WIDE in main.js)


def norm(w):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", w).lower())


def ratio(a, b):
    return SequenceMatcher(None, a, b).ratio()


def near_exact(a, b, thr=0.9):
    """For merged / split words: the joined letters must be (almost) identical."""
    return min(len(a), len(b)) >= 4 and abs(len(a) - len(b)) <= 1 and ratio(a, b) >= thr


def similar(a, b, thr):
    if min(len(a), len(b)) < SHORT_WORD:
        thr = max(thr, 0.8)
    return ratio(a, b) >= thr


def punct(t):
    m = re.match(r"^([^\w]*)(.*?)([^\w]*)$", t, re.U)
    return m.group(1), m.group(2), m.group(3)


def swap_words(old, script_toks):
    """Use the script's spelling but keep the transcript's own punctuation."""
    cores = [punct(t)[1] or t for t in script_toks]
    if len(old) == len(cores):
        return [punct(o)[0] + c + punct(o)[2] for o, c in zip(old, cores)]
    cores[0] = punct(old[0])[0] + cores[0]
    cores[-1] = cores[-1] + punct(old[-1])[2]
    return cores


def tokens(text):
    """Split on spaces, and after every Japanese character (punctuation stays with the character before it)."""
    return re.findall(WIDE + r"[^\w\s]*|(?:(?!" + WIDE + r")\S)+", text)


def join(toks):
    return re.sub("(?<=" + WIDE + ") | (?=" + WIDE + ")", "", " ".join(toks))


def spread(toks, s, e):
    """Divide the time s..e over the tokens by length."""
    total = float(sum(len(t) for t in toks)) or 1.0
    out, span = [], e - s
    for t in toks:
        d = span * len(t) / total
        out.append({"w": t, "s": s, "e": s + d})
        s += d
    return out


def script_tokens(script):
    script = unicodedata.normalize("NFC", script)         # macOS text can store "\u304c" as two characters
    script = re.sub(r"[\u2014\u2013/]", " ", script)      # "word-word" with a long dash, or "obat/item" = two words
    return tokens(script)


def plan_edits(groups, script, mode):
    """groups: list of token lists (one per segment).
    Returns [(group, t0, t1, new_tokens)] meaning groups[group][t0:t1] -> new_tokens (script spelling)."""
    thr = THRESHOLD.get(mode, 0.7)
    st = script_tokens(script)
    s_idx = [i for i, t in enumerate(st) if norm(t)]
    sn = [norm(st[i]) for i in s_idx]
    flat = [(g, i) for g, toks in enumerate(groups) for i, t in enumerate(toks) if norm(t)]
    cn = [norm(groups[g][i]) for g, i in flat]
    if not sn or not cn:
        return []
    anchored = [False] * len(cn)
    edits, pending = [], []

    for tag, i1, i2, j1, j2 in SequenceMatcher(None, cn, sn, autojunk=False).get_opcodes():
        if tag == "equal":
            for i in range(i1, i2):
                anchored[i] = True
            continue
        if tag != "replace":
            continue
        na, nb = i2 - i1, j2 - j1
        if na > 8 or nb > 12:
            continue
        # walk the mismatched stretch in order; "spans" are the parts we could pair up
        spans, i, j = [], i1, j1
        while i < i2:
            hit = None
            for k in range(j, j2):
                for L in (3, 2):        # several heard words -> one script word ("Can not" -> "Cannot")
                    if i + L <= i2 and len({flat[x][0] for x in range(i, i + L)}) == 1 \
                            and near_exact("".join(cn[i:i + L]), sn[k]):
                        hit = (i, i + L, k, k + 1)
                        break
                if hit:
                    break
                for L in (3, 2):        # one heard word -> several script words ("disini" -> "di sini")
                    if k + L <= j2 and near_exact(cn[i], "".join(sn[k:k + L])):
                        hit = (i, i + 1, k, k + L)
                        break
                if hit:
                    break
            if hit is None:             # plain typo
                best, bk = 0.0, None
                for k in range(j, j2):
                    r = ratio(cn[i], sn[k])
                    if r > best and similar(cn[i], sn[k], thr):
                        best, bk = r, k
                if bk is not None:
                    hit = (i, i + 1, bk, bk + 1)
            if hit is None:
                i += 1
                continue
            ia, ib, ka, kb = hit
            tis = [flat[x][1] for x in range(ia, ib)]
            edits.append((flat[ia][0], min(tis), max(tis) + 1, [st[s_idx[x]] for x in range(ka, kb)]))
            for x in range(ia, ib):
                anchored[x] = True
            spans.append(hit)
            i, j = ib, kb
        # whatever is left between the paired parts is a candidate for the "mis-heard" pass
        pi, pk = i1, j1
        for ia, ib, ka, kb in spans + [(i2, i2, j2, j2)]:
            if ia > pi and ka > pk:
                pending.append((pi, ia, pk, ka))
            pi, pk = ib, kb

    if mode != "careful":
        for i1, i2, j1, j2 in pending:
            same_max, diff_max = (1, 2) if mode == "normal" else (3, 4)
            need = 2        # matching words required on BOTH sides of a mis-heard word
            if re.search(WIDE, "".join(cn[i1:i2] + sn[j1:j2])):     # characters: a Japanese word is about two
                same_max, diff_max, need = same_max * 2, diff_max * 2, need * 2
            na, nb = i2 - i1, j2 - j1
            if na == nb:
                if na > same_max:
                    continue
            elif na > diff_max or nb > diff_max:
                continue
            left, k = 0, i1 - 1
            while k >= 0 and anchored[k]:
                left, k = left + 1, k - 1
            right, k = 0, i2
            while k < len(cn) and anchored[k]:
                right, k = right + 1, k + 1
            if left < need or right < need:
                continue
            if na == nb:
                for off in range(na):
                    if not anchored[i1 + off]:
                        g, ti = flat[i1 + off]
                        edits.append((g, ti, ti + 1, [st[s_idx[j1 + off]]]))
            else:
                gs = {flat[k][0] for k in range(i1, i2)}
                if len(gs) == 1:
                    tis = [flat[k][1] for k in range(i1, i2)]
                    edits.append((gs.pop(), min(tis), max(tis) + 1, [st[s_idx[j]] for j in range(j1, j2)]))
    return edits


def apply_to_segments(segments, script, mode):
    groups = []
    for seg in segments:
        if seg.get("words"):
            seg["words"] = [x for w in seg["words"] for x in spread(tokens(w["w"]), w["s"], w["e"])]
            groups.append([w["w"] for w in seg["words"]])
        else:
            groups.append(tokens(seg.get("text", "")))
    edits = plan_edits(groups, script, mode)
    fixes = []
    for g, t0, t1, new in sorted(edits, key=lambda e: (e[0], -e[1])):
        seg = segments[g]
        old_toks = groups[g][t0:t1]
        new_toks = swap_words(old_toks, new)
        fixes.append({"segment": g + 1, "from": join(old_toks), "to": join(new_toks)})
        if seg.get("words"):
            old = seg["words"][t0:t1]
            if len(new_toks) == len(old):
                repl = [{"w": nt, "s": o["s"], "e": o["e"]} for nt, o in zip(new_toks, old)]
            else:                                   # re-spread the replaced span over the new words
                repl = spread(new_toks, old[0]["s"], old[-1]["e"])
            seg["words"][t0:t1] = repl
            groups[g][t0:t1] = new_toks
            seg["text"] = join(w["w"] for w in seg["words"])
        else:
            groups[g][t0:t1] = new_toks
            seg["text"] = join(groups[g])
    fixes.sort(key=lambda f: f["segment"])
    return fixes


def main():
    data = json.load(open(sys.argv[1], "r", encoding="utf-8"))
    segs = data["segments"]
    fixes = apply_to_segments(segs, data.get("script", ""), data.get("mode", "normal"))
    json.dump({"segments": segs, "fixes": fixes}, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False)


if __name__ == "__main__":
    main()
