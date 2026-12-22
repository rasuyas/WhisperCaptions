# Whisper Captions

A Premiere Pro panel that transcribes the selected audio clips locally with [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and puts the result on a caption track.

- Indonesian, English, Japanese and Malay in the language list; auto-detect covers the other Whisper languages
- Adjust words and characters per line after transcribing, with a live preview
- Paste the original script to fix typos and mis-heard words while keeping the timing
- Create a caption track in the active sequence, or just save an SRT

## Requirements

- Premiere Pro 15.0 or later, on Windows or macOS (developed on Windows)
- Python 3 with faster-whisper (both installers install faster-whisper for you)
- ffmpeg

If the panel cannot find Python or ffmpeg, set its location with the gear button in the panel. The Whisper model is downloaded the first time it is used.

## Install (Windows)

Download the source from the [latest release](https://github.com/rasuyas/WhisperCaptions/releases/latest) (or clone this repo) and double-click `install.bat`. It does steps 1 and 2 below and installs faster-whisper. To do it by hand:

1. Clone or copy this repo to `%APPDATA%\Adobe\CEP\extensions\WhisperCaptions`.
2. The panel is unsigned, so allow unsigned CEP extensions. This applies to every CEP extension, not only this one. In PowerShell:

   ```powershell
   9..12 | ForEach-Object { reg add "HKCU\Software\Adobe\CSXS.$_" /v PlayerDebugMode /t REG_SZ /d 1 /f }
   ```

3. Restart Premiere Pro and open **Window > Extensions > Whisper Captions**.

## Install (macOS)

Install Python 3 and ffmpeg first, for example with [Homebrew](https://brew.sh): `brew install python@3.12 ffmpeg`. Then download the source from the [latest release](https://github.com/rasuyas/WhisperCaptions/releases/latest) (or clone this repo) and run this in Terminal from its folder:

```sh
bash install.command
```

It copies the panel to `~/Library/Application Support/Adobe/CEP/extensions/WhisperCaptions`, allows unsigned CEP extensions (for every CEP extension, not only this one), and installs faster-whisper into its own environment at `~/Library/Application Support/WhisperCaptions/venv`, which the panel uses by default. You can also double-click `install.command`; if macOS blocks it, allow it under **System Settings > Privacy & Security**.

Restart Premiere Pro and open **Window > Extensions > Whisper Captions**. Transcription on a Mac runs on the CPU.

## Update

When a newer [release](https://github.com/rasuyas/WhisperCaptions/releases/latest) exists, an **Update** button appears at the top of the panel. Click it, then restart Premiere Pro. Version 1.0.1 and older have no button: install the new version once by hand. If you cloned the repo into the extensions folder, use `git pull` instead.

For a new release, set the version in `CSXS/manifest.xml` (twice) to the same number as the release tag.

## Use

1. Select the audio clips on the timeline and click **Transcribe selected clip(s)**.
2. Adjust the line length. Optionally paste your script in the **Script** tab and click **Apply**. Japanese is compared character by character, so it needs **Normal** or **Loose**; **Careful** changes nothing there.
3. Click **Create captions in sequence**, or **SRT** to only save the file. The Log tab shows where it was saved.

## License

[Apache License 2.0](LICENSE). Copyright 2026 Rasuyas.
