(function () {
  var req = (typeof require !== "undefined") ? require : window.cep_node.require;
  var cp = req("child_process"), fs = req("fs"), os = req("os"), path = req("path");
  function $(id) { return document.getElementById(id); }

  var outDir = path.join(os.tmpdir(), "WhisperCaptions");
  try { fs.mkdirSync(outDir); } catch (e) {}
  var srtDir = path.join(os.homedir(), "WhisperCaptions");   // not temp: the Premiere project links to these files

  var mac = process.platform === "darwin";
  // apps opened from Finder get a bare PATH without Homebrew or python.org, where ffmpeg and python3 live
  if (mac) process.env.PATH = "/opt/homebrew/bin:/usr/local/bin:" + process.env.PATH;
  var venvPython = path.join(os.homedir(), "Library", "Application Support", "WhisperCaptions", "venv", "bin", "python");   // made by install.command
  // otherwise Premiere takes Cmd+A/Z/X/C/V before the panel's text boxes see them (values are macOS key codes)
  if (mac) window.__adobe_cep__.invokeSync("registerKeyEventsInterest", JSON.stringify([0, 6, 7, 8, 9].map(function (k) { return { keyCode: k, metaKey: true }; })));

  var state = { segments: [], raw: [] };   // raw = transcript before script correction
  var logEl = $("log");
  var panelMeta = $("panelMeta");
  function setMeta(msg, kind) {
    if (!panelMeta) return;
    panelMeta.textContent = msg;
    panelMeta.className = "sp-tab-meta" + (kind ? " " + kind : "");
  }
  function log(m) { logEl.textContent += m + "\n"; logEl.scrollTop = logEl.scrollHeight; }
  function clearLog() { logEl.textContent = ""; }

  // ---------- tabs & paths popover ----------
  var tabButtons = Array.prototype.slice.call(document.querySelectorAll(".sp-tab"));
  var tabPanels = {
    preview: $("panePreview"),
    script: $("paneScript"),
    log: $("paneLog")
  };
  function switchTab(name) {
    tabButtons.forEach(function (b) {
      var active = b.getAttribute("data-tab") === name;
      b.toggleAttribute("data-active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    });
    Object.keys(tabPanels).forEach(function (k) {
      if (tabPanels[k]) tabPanels[k].classList.toggle("is-active", k === name);
    });
  }
  tabButtons.forEach(function (b) {
    b.onclick = function () { switchTab(b.getAttribute("data-tab")); };
  });

  var pathsBtn = $("pathsBtn"), pathsPop = $("pathsPop"), pathsClose = $("pathsClose");
  function setPathsOpen(open) {
    pathsBtn.setAttribute("aria-expanded", open ? "true" : "false");
    pathsPop.classList.toggle("is-open", open);
  }
  pathsBtn.onclick = function (e) { e.stopPropagation(); setPathsOpen(!pathsPop.classList.contains("is-open")); };
  pathsClose.onclick = function () { setPathsOpen(false); saveSettings(); };
  document.addEventListener("click", function (e) {
    if (!pathsPop.contains(e.target) && e.target !== pathsBtn) setPathsOpen(false);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && pathsPop.classList.contains("is-open")) setPathsOpen(false);
  });

  // ---------- strictness pill control (synced with #scriptMode select) ----------
  var modeSegButtons = Array.prototype.slice.call(document.querySelectorAll("#scriptModeSeg button"));
  function syncModeSeg() {
    var val = $("scriptMode").value;
    modeSegButtons.forEach(function (b) {
      b.toggleAttribute("data-active", b.getAttribute("data-mode") === val);
    });
  }
  modeSegButtons.forEach(function (b) {
    b.onclick = function () {
      $("scriptMode").value = b.getAttribute("data-mode");
      syncModeSeg();
      saveSettings();
      applyScript(false);
    };
  });

  // ---------- slider blue rail fill ----------
  function updateSliderFill(el) {
    var min = parseFloat(el.min) || 0, max = parseFloat(el.max) || 100, val = parseFloat(el.value) || 0;
    var pct = ((val - min) / (max - min)) * 100;
    el.style.setProperty("--pct", pct.toFixed(1) + "%");
  }

  // ---------- settings (remembered between sessions) ----------
  var FIELDS = ["python", "ffmpeg", "model", "lang", "device", "words", "vad", "maxWords", "maxChars", "scriptMode"];
  function loadSettings() {
    FIELDS.forEach(function (id) {
      var v = null;
      try { v = localStorage.getItem("wc_" + id); } catch (e) {}
      if (v === null) return;
      if ($(id).type === "checkbox") $(id).checked = (v === "1"); else $(id).value = v;
    });
  }
  function loadScript() { try { $("script").value = localStorage.getItem("wc_script") || ""; } catch (e) {} }
  function saveScript() { try { localStorage.setItem("wc_script", $("script").value); } catch (e) {} }
  function saveSettings() {
    FIELDS.forEach(function (id) {
      try { localStorage.setItem("wc_" + id, $(id).type === "checkbox" ? ($(id).checked ? "1" : "0") : $(id).value); } catch (e) {}
    });
  }

  // ---------- helpers ----------
  function evalScript(script) {
    return new Promise(function (resolve) { window.__adobe_cep__.evalScript(script, resolve); });
  }
  function extPath() {
    var p = decodeURI(window.__adobe_cep__.getSystemPath("extension")).replace(/^file:\/\//, "");
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return p;
  }
  function pythonCmd() {
    var v = $("python").value;
    if (v && v !== "python") return v;   // "python" is the field's default; macOS has no such command
    if (!mac) return "python";
    return fs.existsSync(venvPython) ? venvPython : "python3";
  }
  function runProc(cmd, args, onLine) {
    return new Promise(function (resolve, reject) {
      var p;
      try { p = cp.spawn(cmd, args); } catch (e) { reject(e); return; }
      var buf = "", errTail = "";
      p.stdout.on("data", function (d) {
        buf += d.toString();
        var lines = buf.split(/\r?\n/); buf = lines.pop();
        if (onLine) lines.forEach(onLine);
      });
      p.stderr.on("data", function (d) { errTail = (errTail + d.toString()).slice(-1500); });
      p.on("error", function (e) { reject(new Error("Could not start " + cmd + ": " + e.message)); });
      p.on("close", function (code) { resolve({ code: code, err: errTail }); });
    });
  }
  function setProgress(frac) {
    var f = Math.max(0, Math.min(1, frac || 0));
    $("progFill").style.transform = "scaleX(" + f + ")";
    $("prog").setAttribute("aria-valuenow", String(Math.round(f * 100)));
  }

  // ---------- line splitting (re-runs instantly when sliders move) ----------
  var WIDE = /[\u3001-\u30ff\u3400-\u9fff\uff00-\uffef]/;   // kana, kanji, full-width forms: written without spaces
  var NO_START = /[、。，．！？…・：；）」』】〕〉》〜～ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ!?,.:;)\]}"'”’%]/;   // may not begin a line
  var NO_END = /[「『（【〔〈《(\[{“‘]/;   // may not end a line
  // shortcut: Premiere 2021 (Chromium 74) has no Intl.Segmenter, so there each Japanese character counts as a word; drop when 2022 is the minimum
  var segmenter = Intl.Segmenter && new Intl.Segmenter("ja", { granularity: "word" });

  function addText(a, b) { return a + (!a || WIDE.test(a.slice(-1)) || WIDE.test(b.charAt(0)) ? "" : " ") + b; }

  // Whisper's Japanese pieces are not words: put the text back together and cut it where a line may break
  function splitWide(tokens) {
    var text = "", times = [], out = [], pos = 0;
    tokens.forEach(function (tk) {
      var next = addText(text, tk.t), n = tk.t.length, d = (tk.e - tk.s) / n;
      if (next.length > text.length + n) times.push(null);   // the space
      for (var i = 0; i < n; i++) times.push({ s: tk.s + d * i, e: i === n - 1 ? tk.e : tk.s + d * (i + 1) });
      text = next;
    });
    if (!WIDE.test(text)) return tokens;
    var parts = segmenter ? Array.from(segmenter.segment(text), function (x) { return x.segment; }) : Array.from(text);
    parts.forEach(function (p) {
      var before = text.charAt(pos - 1), first = p.charAt(0), end = pos + p.length;
      if (first !== " ") {
        if (out.length && before !== " " && (NO_START.test(first) || NO_END.test(before) || !(WIDE.test(before) || WIDE.test(first)))) {
          out[out.length - 1].t += p; out[out.length - 1].e = times[end - 1].e;
        } else out.push({ t: p, s: times[pos].s, e: times[end - 1].e });
      }
      pos = end;
    });
    return out;
  }

  function tokensOf(seg) {
    if (seg.words && seg.words.length) {
      return splitWide(seg.words.map(function (w) { return { t: w.w, s: w.s, e: w.e }; }));
    }
    // no word timing: spread the segment time over words by character count
    var parts = seg.text.split(/\s+/).filter(Boolean), total = 0, i;
    for (i = 0; i < parts.length; i++) total += parts[i].length;
    total = total || 1;
    var t = seg.start, dur = seg.end - seg.start, out = [];
    parts.forEach(function (p) {
      var d = dur * p.length / total;
      out.push({ t: p, s: t, e: t + d });
      t += d;
    });
    return splitWide(out);
  }

  function buildCues(maxW, maxC) {
    var cues = [];
    state.segments.forEach(function (seg) {
      var cur = [], curText = "";
      function flush() {
        if (!cur.length) return;
        cues.push({ s: cur[0].s, e: cur[cur.length - 1].e, text: curText });
        cur = []; curText = "";
      }
      tokensOf(seg).forEach(function (tk) {
        var nextText = addText(curText, tk.t);
        if (cur.length && (cur.length + 1 > maxW || nextText.length > maxC)) {
          flush();
          nextText = tk.t;
        }
        cur.push(tk); curText = nextText;
      });
      flush();
    });
    cues.sort(function (a, b) { return a.s - b.s; });   // overlapping clips interleave
    var i;
    for (i = 0; i < cues.length; i++) if (cues[i].e - cues[i].s < 0.1) cues[i].e = cues[i].s + 0.1;
    for (i = 0; i < cues.length - 1; i++) if (cues[i].e > cues[i + 1].s) cues[i].e = Math.max(cues[i].s + 0.02, cues[i + 1].s);
    return cues;
  }

  function p2(n) { return (n < 10 ? "0" : "") + n; }
  function ts(x) {
    var ms = Math.round(Math.max(0, x) * 1000);
    var h = Math.floor(ms / 3600000); ms -= h * 3600000;
    var m = Math.floor(ms / 60000); ms -= m * 60000;
    var s = Math.floor(ms / 1000); ms -= s * 1000;
    return p2(h) + ":" + p2(m) + ":" + p2(s) + "," + ("00" + ms).slice(-3);
  }
  function toSrt(cues) {
    return cues.map(function (c, i) { return (i + 1) + "\n" + ts(c.s) + " --> " + ts(c.e) + "\n" + c.text + "\n"; }).join("\n");
  }

  function shortTs(x) {
    var ms = Math.round(Math.max(0, x) * 1000);
    var m = Math.floor(ms / 60000); ms -= m * 60000;
    var s = Math.floor(ms / 1000); ms -= s * 1000;
    return p2(m) + ":" + p2(s) + "." + p2(Math.floor(ms / 10));
  }
  function refreshLabels() {
    $("mwVal").textContent = $("maxWords").value + " words";
    $("mcVal").textContent = $("maxChars").value + " chars";
    updateSliderFill($("maxWords"));
    updateSliderFill($("maxChars"));
  }
  function showPreview() {
    var list = $("cueList");
    if (!state.segments.length) {
      if (list) list.innerHTML = "<div class=\"sp-empty\">Select audio clip(s) on the timeline and click <b>Transcribe</b> to preview caption lines.</div>";
      return;
    }
    var cues = buildCues(+$("maxWords").value, +$("maxChars").value);
    setMeta(cues.length + " cues", "");
    if (list) {
      list.innerHTML = "";
      var frag = document.createDocumentFragment();
      cues.forEach(function (c) {
        var row = document.createElement("div");
        row.className = "sp-cue";
        var tsEl = document.createElement("span");
        tsEl.className = "sp-cue-ts";
        tsEl.textContent = shortTs(c.s);
        var txtEl = document.createElement("span");
        txtEl.className = "sp-cue-txt";
        txtEl.title = c.text;
        txtEl.textContent = c.text;
        row.appendChild(tsEl);
        row.appendChild(txtEl);
        frag.appendChild(row);
      });
      list.appendChild(frag);
    }
  }

  // ---------- transcribe ----------
  function cleanupJobs() {
    try {
      fs.readdirSync(outDir).forEach(function (f) {
        if (/^(clip\d+\.(wav|json)|jobs\.json)$/.test(f)) {
          try { fs.unlinkSync(path.join(outDir, f)); } catch (e) {}
        }
      });
    } catch (e) {}
  }

  function transcribe() {
    saveSettings(); clearLog(); setProgress(0);
    switchTab("log");
    setMeta("Transcribing…", "");
    var segments = [];
    var ffmpeg = $("ffmpeg").value || "ffmpeg", python = pythonCmd();
    var script = path.join(extPath(), "python", "transcribe.py");
    log("Reading selected clips...");
    $("btnTranscribe").disabled = true;
    return evalScript("getSelectedAudioClips()").then(function (res) {
      var data;
      try { data = JSON.parse(res); } catch (e) { throw new Error(res); }
      if (data.error) throw new Error(data.error);
      if (!data.clips.length) throw new Error("Select the audio clip(s) on the timeline first.");
      var clips = data.clips;
      var jobs = [];
      var chain = Promise.resolve();
      clips.forEach(function (clip, idx) {
        chain = chain.then(function () {
          if (!clip.path) throw new Error("No media path for clip: " + clip.name);
          var wav = path.join(outDir, "clip" + idx + ".wav");
          var json = path.join(outDir, "clip" + idx + ".json");
          jobs.push({ audio: wav, out: json });
          log("[" + (idx + 1) + "/" + clips.length + "] Extracting audio: " + clip.name);
          var ffArgs = ["-y", "-ss", String(clip.inPt), "-t", String(clip.outPt - clip.inPt), "-i", clip.path,
                        "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav];
          return runProc(ffmpeg, ffArgs).then(function (r) {
            if (r.code !== 0) throw new Error("ffmpeg failed:\n" + r.err);
          });
        });
      });
      return chain.then(function () {
        var jobsFile = path.join(outDir, "jobs.json");
        fs.writeFileSync(jobsFile, JSON.stringify(jobs), "utf8");
        log("Transcribing " + clips.length + " clip(s)...");
        var pyArgs = [script, jobsFile, "--model", $("model").value, "--language", $("lang").value, "--device", $("device").value];
        if ($("words").checked) pyArgs.push("--words");
        if ($("vad").checked) pyArgs.push("--vad");
        var pyErr = "";
        return runProc(python, pyArgs, function (line) {
          var m; try { m = JSON.parse(line); } catch (e) { return; }
          if (m.type === "progress") setProgress((m.index + m.pct / 100) / clips.length);
          else if (m.type === "clip_done") {
            setProgress((m.index + 1) / clips.length);
            log("[" + (m.index + 1) + "/" + clips.length + "] Transcribed (" + m.language + ", " + m.device + ")");
          }
          else if (m.type === "status") log(m.message);
          else if (m.type === "error") pyErr = m.message;
          else if (m.type === "done") log("Finished " + m.count + " clip(s) on " + m.device);
        }).then(function (r2) {
          if (r2.code !== 0) throw new Error(pyErr || r2.err || "Python exited with code " + r2.code);
          clips.forEach(function (clip, idx) {
            var result = JSON.parse(fs.readFileSync(jobs[idx].out, "utf8"));
            result.segments.forEach(function (seg) {
              seg.start += clip.start; seg.end += clip.start;
              if (seg.words) seg.words.forEach(function (w) { w.s += clip.start; w.e += clip.start; });
              segments.push(seg);
            });
          });
          segments.sort(function (a, b) { return a.start - b.start; });
        });
      });
    }).then(function () {
      cleanupJobs();
      setProgress(1);
      state.segments = segments; state.raw = clone(segments);
      return applyScript(true).then(function () {
        log("Done. Adjust the sliders, then create the captions.");
        switchTab("preview");
      });
    }).catch(function (e) {
      cleanupJobs();
      log("ERROR: " + (e.message || e));
      setMeta("Error", "is-err");
      switchTab("log");
    }).then(function () { $("btnTranscribe").disabled = false; });
  }

  // ---------- script correction ----------
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function setFix(msg, fixes) {
    $("fixInfo").textContent = msg;
    var el = $("fixLog"), wrap = $("fixLogWrap"), tab = $("tabScript");
    if (!fixes || !fixes.length) {
      wrap.classList.remove("is-open");
      wrap.setAttribute("aria-hidden", "true");
      if (tab) tab.textContent = "Script";
      return;
    }
    if (tab) tab.textContent = "Script · " + fixes.length;
    var lines = fixes.slice(0, 80).map(function (f) { return "#" + f.segment + "   " + f.from + "   ->   " + f.to; });
    if (fixes.length > 80) lines.push("... and " + (fixes.length - 80) + " more");
    el.textContent = lines.join("\n");
    wrap.setAttribute("aria-hidden", "false");
    wrap.classList.add("is-open");
  }
  var scriptRun = 0, scriptDone = Promise.resolve();   // newest run number, and the promise of the newest run
  function fixesDone() {
    var p = scriptDone;
    return p.then(function () { return p === scriptDone ? undefined : fixesDone(); });
  }
  // Always starts from the untouched transcript (state.raw), so changing the script or strictness is safe to redo.
  function applyScript(auto) {
    if (!state.raw.length) { if (!auto) setFix("Transcribe first.", []); return Promise.resolve(); }
    var run = ++scriptRun, script = $("script").value.trim();
    if (!script) { state.segments = clone(state.raw); setFix("", []); showPreview(); return Promise.resolve(); }
    var inF = path.join(outDir, "script_in" + run + ".json"), outF = path.join(outDir, "script_out" + run + ".json");
    setFix("Checking against script...", []);
    scriptDone = Promise.resolve().then(function () {
      fs.writeFileSync(inF, JSON.stringify({ segments: state.raw, script: script, mode: $("scriptMode").value }), "utf8");
      return runProc(pythonCmd(), [path.join(extPath(), "python", "script_fix.py"), inF, outF]);
    }).then(function (r) {
      if (r.code !== 0) throw new Error(r.err || ("Python exited with code " + r.code));
      var res = JSON.parse(fs.readFileSync(outF, "utf8"));
      if (run !== scriptRun) return;
      state.segments = res.segments;
      setFix(res.fixes.length ? res.fixes.length + " correction(s) applied" : "No corrections needed", res.fixes);
      showPreview();
    }).catch(function (e) {
      if (run !== scriptRun) return;
      state.segments = clone(state.raw);
      setFix("Script check failed: " + (e.message || e), []);
      showPreview();
    }).then(function () {
      [inF, outF].forEach(function (f) { try { fs.unlinkSync(f); } catch (e) {} });
    });
    return scriptDone;
  }

  // ---------- output ----------
  function writeSrt() {
    var cues = buildCues(+$("maxWords").value, +$("maxChars").value);
    var stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    try { fs.mkdirSync(srtDir); } catch (e) {}
    var file = path.join(srtDir, "captions_" + stamp + ".srt");
    fs.writeFileSync(file, "\ufeff" + toSrt(cues), "utf8");
    return { file: file, count: cues.length };
  }
  function needTranscript() {
    if (!state.segments.length) {
      log("Transcribe first.");
      setMeta("Transcribe first", "is-err");
      switchTab("log");
      return true;
    }
    return false;
  }
  function createCaptions() {
    if (needTranscript()) return;
    saveSettings();
    fixesDone().then(function () {
      var r = writeSrt();
      log("Saved " + r.count + " lines: " + r.file);
      setMeta("Importing…", "");
      return evalScript("importCaptions(" + JSON.stringify(r.file) + ")").then(function (res) {
        log(res);
        if (/^OK/.test(res)) { setMeta("Imported " + r.count, "is-ok"); return; }
        setMeta("Import failed", "is-err");
        switchTab("log");
      });
    }).catch(function (e) { log("ERROR: " + (e.message || e)); setMeta("Error", "is-err"); });
  }
  function saveSrtOnly() {
    if (needTranscript()) return;
    fixesDone().then(function () {
      var r = writeSrt();
      log("Saved " + r.count + " lines: " + r.file);
      setMeta("Saved .srt", "is-ok");
    }).catch(function (e) { log("ERROR: " + (e.message || e)); setMeta("Error", "is-err"); });
  }

  // ---------- updates (from the latest GitHub release) ----------
  var btnUpdate = $("btnUpdate");
  function checkUpdate() {
    if (fs.existsSync(path.join(extPath(), ".git"))) return Promise.resolve();   // a clone updates with git; do not overwrite work in it
    return Promise.resolve().then(function () {
      return fetch("https://api.github.com/repos/rasuyas/WhisperCaptions/releases/latest");
    }).then(function (r) {
      if (!r.ok) throw new Error("GitHub answered " + r.status);
      return r.json();
    }).then(function (rel) {
      var current = /ExtensionBundleVersion="([^"]+)"/.exec(fs.readFileSync(path.join(extPath(), "CSXS", "manifest.xml"), "utf8"))[1];
      var latest = rel.tag_name.replace(/^v/, "");
      if (latest.localeCompare(current, "en", { numeric: true }) <= 0) return;
      btnUpdate.textContent = "Update to " + latest;
      btnUpdate.style.display = "";
      btnUpdate.onclick = function () { return installUpdate(rel.tarball_url); };
    }).catch(function (e) { log("Could not check for updates: " + (e.message || e)); });
  }
  function installUpdate(url) {
    var file = path.join(outDir, "update.tar.gz");
    // full path: Git's tar may come first on PATH, and it reads "C:" as a host name
    var tar = mac ? "tar" : path.join(process.env.SystemRoot, "System32", "tar.exe");
    function run(cmd, args) {
      return runProc(cmd, args).then(function (r) { if (r.code !== 0) throw new Error(r.err || cmd + " exited with code " + r.code); });
    }
    var unpack = ["-xf", file, "-C", extPath(), "--strip-components=1"];
    btnUpdate.disabled = true;
    btnUpdate.textContent = "Updating…";
    return run("curl", ["-fsSL", "-o", file, url]).then(function () {
      return run(tar, ["--exclude", "*/CSXS/*"].concat(unpack));
    }).then(function () {
      return run(tar, unpack);   // the manifest holds the version, so it goes last: a failed update is offered again
    }).then(function () {
      btnUpdate.textContent = "Restart Premiere";
      log("Updated. Restart Premiere Pro to use the new version.");
    }).catch(function (e) {
      btnUpdate.disabled = false;
      btnUpdate.textContent = "Retry update";
      log("ERROR: update failed: " + (e.message || e));
      switchTab("log");
    }).then(function () { try { fs.unlinkSync(file); } catch (e) {} });
  }

  loadSettings(); loadScript(); syncModeSeg(); refreshLabels();
  ["maxWords", "maxChars"].forEach(function (id) {
    $(id).oninput = function () { refreshLabels(); showPreview(); };
    $(id).onchange = saveSettings;
  });
  var scriptTimer = null;
  $("script").oninput = function () { clearTimeout(scriptTimer); scriptTimer = setTimeout(saveScript, 400); };
  $("script").onchange = function () { saveScript(); applyScript(false); };   // fires when you click out of the box
  $("scriptMode").onchange = function () { saveSettings(); applyScript(false); };
  $("btnScriptApply").onclick = function () { saveScript(); applyScript(false); };
  $("btnScriptClear").onclick = function () { $("script").value = ""; saveScript(); applyScript(false); };
  $("btnScriptLoad").onclick = function () {
    var r = window.cep.fs.showOpenDialogEx(false, false, "Select script", "", ["txt", "md"]);
    if (!r || !r.data || !r.data.length) return;
    try { $("script").value = fs.readFileSync(r.data[0], "utf8"); saveScript(); applyScript(false); }
    catch (e) { setFix("Could not read that file.", []); }
  };
  $("btnTranscribe").onclick = transcribe;
  $("btnCreate").onclick = createCaptions;
  $("btnSrt").onclick = saveSrtOnly;
  checkUpdate();
})();
