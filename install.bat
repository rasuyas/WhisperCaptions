@echo off
setlocal
set "SRC=%~dp0."
set "DEST=%APPDATA%\Adobe\CEP\extensions\WhisperCaptions"

echo Copying the panel to "%DEST%"
robocopy "%SRC%" "%DEST%" index.html LICENSE >nul
if errorlevel 8 goto :failed
for %%d in (CSXS host js python) do (
    robocopy "%SRC%\%%d" "%DEST%\%%d" /e /xd __pycache__ >nul
    if errorlevel 8 goto :failed
)

echo Allowing unsigned CEP extensions
for %%v in (9 10 11 12) do (
    reg add "HKCU\Software\Adobe\CSXS.%%v" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul
    if errorlevel 1 goto :failed
)

echo Installing faster-whisper
python -m pip install faster-whisper
if errorlevel 1 echo WARNING: could not install faster-whisper. Install Python, then run this again.

where ffmpeg >nul 2>&1
if errorlevel 1 echo WARNING: ffmpeg is not on your PATH. Install it, or set its location in the panel's gear menu.

echo.
echo Done. Restart Premiere Pro and open Window ^> Extensions ^> Whisper Captions.
pause
exit /b 0

:failed
echo.
echo Install failed.
pause
exit /b 1
