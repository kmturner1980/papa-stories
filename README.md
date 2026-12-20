# Papa Stories

## GitHub Pages edition

Publish from **main /(root)** (the root redirects to docs/ and includes the custom domain configuration) in GitHub Settings → Pages → Deploy from a branch. The static site runs at https://stories.kmturner.com/ once GitHub deploys it and the custom DNS and certificate are active. Enable Enforce HTTPS in Pages settings when available. Only public assets belong in docs/. Keep recordings, backup ZIPs and private information outside the repository.

Use an up-to-date browser in a regular, private-to-you profile. The app saves audio and transcripts in IndexedDB on that device. Other users do not see your library. Browser storage is shared across the same origin, including other projects on the same GitHub Pages hostname. Use a dedicated origin for stronger isolation. There is no login or automatic cross-device library.

Record or upload one story per chapter. Keep the tab open during transcription. The first run downloads the quantized Xenova/whisper-tiny.en model from Hugging Face. Audio stays on the device. The model runs in a browser worker and may be slow or run out of memory on phones. If it fails, retry on a reliable connection or type the transcript. Use Export book for an editable Word manuscript.

### OneDrive backups

1. On a computer with OneDrive sync, create a dedicated, private folder in OneDrive. Open the site in desktop Edge or Chrome. Select **OneDrive backups → Choose synced folder** and select that folder. Grant write access again if prompted in future sessions.
2. The site writes ZIP snapshots of your recordings and subsequent changes into the selected folder. Verify the sync status in OneDrive itself. This is a local folder integration, with no Microsoft credentials or direct cloud access. Never pick a public or shared folder. The unencrypted snapshots include original audio, and each version consumes storage.
3. On phones and browsers without a folder picker, use **Download backup** after each session and save the ZIP to OneDrive. Large libraries may require a desktop. A Word export alone does not preserve audio.
4. Use **Restore ZIP** on another device to import missing chapters. For individual chapter backups, restore the newest version first. Existing chapters are skipped. Deleting a browser chapter does not remove backup copies. Test recovery before clearing browser data. Keep a second independent copy of family originals.

### Development

Edit the shared public/ UI and pages/ browser code. Run `npm ci --ignore-scripts` then `npm run build` with Node 22+ and commit the resulting docs/ files along with source changes. Preview with `python -m http.server 4173 --bind 127.0.0.1 --directory docs`. The Python server below is an independent alternative and has separate storage.

## Optional Python edition

A single-family, English-language recorder and manuscript builder. Run it on a trusted computer. Anyone who can reach the server can listen, edit and delete stories. Keep the default loopback binding. Use authenticated HTTPS before sharing remotely.

### Local setup

From the project root with Python 3.12, uv and Node with npm installed on Linux:

```bash
npm ci --ignore-scripts --no-audit
bash prepare.sh
uv venv
uv pip install -r requirements.lock
.venv/bin/uvicorn app:app --host 127.0.0.1 --port 3000
```

Open http://localhost:3000 on the same computer. Use one server worker. Large model downloads are needed at setup only. The setup script joins the npm-packaged CTranslate2 Whisper small model parts, checks the provided SHA-256 and copies local fonts. No remote transcription API is used.

## At coffee

- Get everyone's permission. Choose a question, or enter your own under Prompts. Make a short test recording first. Keep the page open and screen awake. Audio is held in memory until you finish. On phones you can also use a voice memo app and upload it later.
- Finish one recording per chapter (250 MB maximum). Wait for the audio saved message. The server transcribes in the background. If interrupted, reopen the chapter after restarting and retry. Review names and dates against the audio and save corrections. Whisper can miss or invent words, particularly around background noise or overlapping voices.
- Export book produces an editable DOCX, oldest upload first, when all chapters have text. Download original audio separately. Samples are fictional and excluded.
- Back up the entire private/ directory to secure storage regularly, or set STORY_DIR to a persistent private directory outside public/. Each chapter consists of a JSON file and its matching audio file. Files are unencrypted. A temporary cloud workspace is not archival storage.

## Checks

With the server running, upload a short voice memo. Check the transcription, play it back, edit the chapter, reload, export and open the DOCX. Delete only the test chapter. Run `.venv/bin/python -m unittest test_stories` with FFmpeg including flite to exercise transcription, audio retrieval, editing, DOCX export and deletion using temporary storage.
