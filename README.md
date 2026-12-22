# Whisper Captions

A Premiere Pro panel that transcribes the selected audio clips locally with [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and puts the result on a caption track.

- Adjust words and characters per line after transcribing, with a live preview
- Paste the original script to fix typos and mis-heard words while keeping the timing
- Create a caption track in the active sequence, or just save an SRT

## Requirements

- Premiere Pro 15.0 or later (developed on Windows)
- Python with faster-whisper: `pip install faster-whisper`
- ffmpeg

If Python or ffmpeg is not on your PATH, set its location with the gear button in the panel. The Whisper model is downloaded the first time it is used.

## Install (Windows)

Download or clone this repo and double-click `install.bat`. It does steps 1 and 2 below and installs faster-whisper. To do it by hand:

1. Clone or copy this repo to `%APPDATA%\Adobe\CEP\extensions\WhisperCaptions`.
2. The panel is unsigned, so allow unsigned CEP extensions. This applies to every CEP extension, not only this one. In PowerShell:

   ```powershell
   9..12 | ForEach-Object { reg add "HKCU\Software\Adobe\CSXS.$_" /v PlayerDebugMode /t REG_SZ /d 1 /f }
   ```

3. Restart Premiere Pro and open **Window > Extensions > Whisper Captions**.

## Use

1. Select the audio clips on the timeline and click **Transcribe selected clip(s)**.
2. Adjust the line length. Optionally paste your script in the **Script** tab and click **Apply**.
3. Click **Create captions in sequence**, or **SRT** to only save the file. The Log tab shows where it was saved.

## License

[MIT](LICENSE)
