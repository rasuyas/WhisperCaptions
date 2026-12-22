#!/bin/bash
# macOS version of install.bat
pause() { [ -t 0 ] && read -r -n 1 -s -p "Press any key to close." && echo; }
failed() { echo; echo "Install failed."; pause; exit 1; }

SRC="$(cd "$(dirname "$0")" && pwd)" || failed
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/WhisperCaptions"
VENV="$HOME/Library/Application Support/WhisperCaptions/venv"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

echo "Copying the panel to \"$DEST\""
mkdir -p "$DEST" || failed
(cd "$SRC" && rsync -a --exclude __pycache__ index.html LICENSE CSXS host js python "$DEST/") || failed

echo "Allowing unsigned CEP extensions"
for v in 9 10 11 12; do
  defaults write "com.adobe.CSXS.$v" PlayerDebugMode -string 1 || failed
done

echo "Installing faster-whisper"
# own environment: Homebrew's Python refuses a plain pip install; rebuild it only if it does not work
whisper() { "$VENV/bin/python" -m pip install --only-binary=:all: faster-whisper && "$VENV/bin/python" -c "import faster_whisper"; }
ok=
[ -x "$VENV/bin/python" ] && whisper && ok=1
# the newest Python often has no ready-made packages yet, so try each one that is installed
for py in python3.14 python3.13 python3.12 python3.11 python3; do
  [ -n "$ok" ] && break
  command -v "$py" >/dev/null || continue
  echo "Trying $("$py" --version)"
  "$py" -m venv --clear "$VENV" && whisper && ok=1
done
if [ -z "$ok" ]; then
  echo "ERROR: could not install faster-whisper (see the messages above)."
  echo "Check your internet connection, run: brew install python@3.12   and then run this again."
  failed
fi

command -v ffmpeg >/dev/null || echo "WARNING: ffmpeg was not found. Install it (brew install ffmpeg), or set its location in the panel's gear menu."

echo
echo "Done. Restart Premiere Pro and open Window > Extensions > Whisper Captions."
pause
exit 0
