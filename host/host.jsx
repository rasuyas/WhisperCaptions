// Whisper Captions - ExtendScript side (Premiere Pro)
function toJSON(v) {
  if (v === null || v === undefined) return "null";
  var t = typeof v;
  if (t === "number") return isFinite(v) ? String(v) : "null";
  if (t === "boolean") return v ? "true" : "false";
  if (t === "string") {
    return '"' + v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n") + '"';
  }
  if (v instanceof Array) {
    var a = [];
    for (var i = 0; i < v.length; i++) a.push(toJSON(v[i]));
    return "[" + a.join(",") + "]";
  }
  var p = [];
  for (var k in v) { if (v.hasOwnProperty(k)) p.push(toJSON(k) + ":" + toJSON(v[k])); }
  return "{" + p.join(",") + "}";
}

function getSelectedAudioClips() {
  var seq = app.project.activeSequence;
  if (!seq) return toJSON({ error: "No active sequence." });
  var out = [], seen = {};
  for (var t = 0; t < seq.audioTracks.numTracks; t++) {
    var tr = seq.audioTracks[t];
    for (var c = 0; c < tr.clips.numItems; c++) {
      var clip = tr.clips[c];
      if (clip.isSelected()) {
        var path = "";
        try { path = clip.projectItem.getMediaPath(); } catch (e) {}
        // linked audio: one file with several streams gives one item per stream
        var key = path + "|" + clip.start.seconds + "|" + clip.inPoint.seconds;
        if (path && seen.hasOwnProperty(key)) continue;
        seen[key] = true;
        var speed = 1, reversed = false;
        try { speed = clip.getSpeed(); reversed = clip.isSpeedReversed(); } catch (e2) {}
        if (reversed || Math.abs(speed - 1) > 0.0001) {
          return toJSON({ error: "Clip speed must be 100% and not reversed, or the captions drift: " + clip.name + ". Render it or reset its speed first." });
        }
        out.push({
          track: t, name: clip.name, path: path,
          start: clip.start.seconds, end: clip.end.seconds,
          inPt: clip.inPoint.seconds, outPt: clip.outPoint.seconds
        });
      }
    }
  }
  out.sort(function (a, b) { return a.start - b.start; });
  return toJSON({ clips: out });
}

function normPath(p) { return String(p).replace(/\\/g, "/").toLowerCase(); }

function findItemByPath(bin, target) {
  for (var i = 0; i < bin.children.numItems; i++) {
    var ch = bin.children[i];
    if (ch.type == ProjectItemType.BIN) {
      var r = findItemByPath(ch, target);
      if (r) return r;
    } else {
      try { if (normPath(ch.getMediaPath()) == target) return ch; } catch (e) {}
    }
  }
  return null;
}

// Imports the SRT (times are already in sequence time) and puts it on a caption track starting at 0
function importCaptions(srtPath) {
  var seq = app.project.activeSequence;
  if (!seq) return "ERR: No active sequence.";
  var bin = app.project.getInsertionBin();
  app.project.importFiles([srtPath], true, bin, false);
  var item = findItemByPath(app.project.rootItem, normPath(srtPath));
  if (!item) return "Imported the SRT, but could not locate it in the project. Drag it onto the timeline manually: " + srtPath;
  var t = new Time();
  t.seconds = 0;
  try {
    seq.createCaptionTrack(item, t, Sequence.CAPTION_FORMAT_SUBTITLE);
    return "OK: caption track created.";
  } catch (e1) {
    try {
      seq.createCaptionTrack(item, 0, Sequence.CAPTION_FORMAT_SUBTITLE);
      return "OK: caption track created.";
    } catch (e2) {
      return "SRT imported into the project, but createCaptionTrack failed (" + e2 + "). Drag it onto the timeline manually.";
    }
  }
}
