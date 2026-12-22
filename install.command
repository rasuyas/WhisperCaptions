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
# own environment: Homebrew's Python refuses a plain pip install; rebuild it only if its Python is gone
{ "$VENV/bin/python" -c "" 2>/dev/null || python3 -m venv --clear "$VENV"; } &&
  "$VENV/bin/python" -m pip install faster-whisper ||
  echo "WARNING: could not install faster-whisper. Install Python 3, then run this again."

command -v ffmpeg >/dev/null || echo "WARNING: ffmpeg was not found. Install it (brew install ffmpeg), or set its location in the panel's gear menu."

echo
echo "Done. Restart Premiere Pro and open Window > Extensions > Whisper Captions."
pause
exit 0
