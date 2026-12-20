# Papa Stories

## GitHub Pages edition

Publish from **main /(root)** (the root redirects to docs/ and includes the custom domain configuration) in GitHub Settings → Pages → Deploy from a branch. The static site runs at https://stories.kmturner.com/ once GitHub deploys it and the custom DNS and certificate are active. Enable Enforce HTTPS in Pages settings when available. Only public assets belong in docs/. Keep recordings, backup ZIPs and private information outside the repository.

### Create a book and tell stories

On a trusted phone or tablet, choose **Create a New Book**. Enter a title, sign in to a personal Microsoft account and choose a new or existing book folder under Apps → Papa Stories. Only the app folder is requested. A desktop synced folder or device-only storage with manual ZIP backups is also available. Existing browser stories appear under Papa’s Stories.

Select **Choose prompts**, search 112 questions by topic or keyword, and tap one or several in the order you want. Start the session. Record each answer and press Finish story, or upload a recording up to 250 MB. Continue with the next question, ask your own, or finish the session. Keep the screen awake and the tab open until saving and transcription finish. Microphone access and sign-in require HTTPS.

Whisper runs in the browser. The first run downloads Xenova/whisper-tiny.en from Hugging Face. Review transcripts for errors and edit before exporting the selected book to Word. On mobile, prefer short recordings to limit memory use. If transcription fails, retry or type the story.

### Microsoft setup for the site owner

1. In Microsoft Entra **App registrations**, register Papa Stories for personal Microsoft accounts. Set the **Single-page application** redirect URI to `https://stories.kmturner.com/docs/` including the trailing slash. For development use the exact local URL of the directory containing the app.
2. Add delegated Microsoft Graph permission `Files.ReadWrite.AppFolder`. Do not create or distribute a client secret. The app uses MSAL redirect sign-in with PKCE.
3. Set `clientId` in [docs/microsoft.json](docs/microsoft.json) to the public Application (client) ID and publish that file once. No rebuild is required. Leave the field empty until registration is complete. Family members select **Sign in with Microsoft** without entering IDs. Connect an existing device-only book via **OneDrive → Link Microsoft OneDrive**.
4. Test with a short recording and verify the files in OneDrive. Cloud folders hold playable audio, a plain text transcript and a recovery ZIP per chapter. Edits replace the corresponding text and ZIP. Uploads use chunked sessions above 4 MiB. Interrupted uploads can be retried from **OneDrive**. Check the status before closing the tab.

### Storage and recovery

This is a private-device workflow. Anyone using this browser profile can read the unencrypted IndexedDB copy. Microsoft sign-in authorizes storage and does not lock the local library. Closing a tab does not sign out. Use **OneDrive → Sign out of Papa Stories** to clear the active Microsoft account from this app. This leaves the local library and your Microsoft browser session intact. Use a private account and a trusted device. Do not clear site data until backups are verified.

On a second device, sign in with the same account and choose an existing book folder. **Retry uploads & load missing stories** imports missing chapters. It does not merge edits to the same chapter. Edit on one device. Deleting a local chapter keeps cloud copies, which can return on import. Save an independent backup with **Download backup**. **Restore ZIP** skips existing chapters. Without Microsoft setup, phone users must save these ZIPs to OneDrive manually.

### Development

Edit the shared public/ UI and pages/ browser code. Run `npm ci --ignore-scripts` then `npm run build` with Node 22+ and commit the resulting docs/ files along with source changes. Run `npm test` for simulated OneDrive tests. Preview with `python -m http.server 4173 --bind 127.0.0.1 --directory docs`. The Python server below is an independent alternative and has separate storage.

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
