# Papa Stories

## GitHub Pages edition

Publish from **main /(root)** (the root redirects to docs/ and includes the custom domain configuration) in GitHub Settings → Pages → Deploy from a branch. The static site runs at https://stories.kmturner.com/ once GitHub deploys it and the custom DNS and certificate are active. Enable Enforce HTTPS in Pages settings when available. Only public assets belong in docs/. Keep recordings, backup ZIPs and private information outside the repository.

### Create a book and tell stories

Choose **Create a New Book** and give it a title. The Pages edition keeps your recordings and transcripts in this browser’s IndexedDB. Use a trusted device and a regular browser profile. Anyone with access to this profile can read the library. Books stay local unless you explicitly enable cloud backup for each one.

Select **Choose prompts**, search 136 questions by topic or keyword, and tap one or several in the order you want. Lessons & Legacy includes 32 questions. Start the session, record each answer or upload an audio file up to 250 MB. Keep the screen awake and the tab open until saving and transcription finish. Microphone access requires HTTPS.

Whisper runs in the browser. The first run downloads Xenova/whisper-tiny.en from Hugging Face. Prefer short recordings on phones to limit memory use. Review transcripts and edit before exporting to Word. If transcription fails, retry or type the story.

### Private Supabase backups

1. In your existing Supabase account, create a dedicated [Papa Stories project](https://supabase.com/dashboard/new). Use a fresh project to keep the app independent of other database and Storage policies.
2. Under Authentication, disable **Allow new users to sign up** and leave anonymous sign-ins off. Keep email/password sign-in enabled. Under **Users**, create a confirmed user for the storyteller. This is an app login, separate from the dashboard login.
3. Run [supabase/setup.sql](supabase/setup.sql) in the SQL Editor. It creates protected books and chapters tables and a private audio bucket. Keep the bucket private. Only signed-in owners can read their rows and stored audio.
4. In [docs/supabase.json](docs/supabase.json) set `url` to the HTTPS project URL without a trailing slash and `publishableKey` to the public key starting with `sb_publishable_`. Publish the file. Never use a service-role key, secret API key or database password in the site. Empty settings keep browser-only mode available.
5. In a book choose **Cloud → Sign in → Back up this book**. The first upload includes all local chapters of that book. Future recordings and edits queue automatically while signed in. Keep the tab open until transcription finishes and the status reads **Backed up**. Use **Sync this book** to retry or pull changes. Backups use private 5 MiB audio parts and a row per chapter. Interrupted uploads can leave parts in Storage until retried.
6. Test a short recording on a trusted device. In a fresh browser choose **Open a cloud book**, sign in as the same user and open the saved book. Verify playback and text. Separate accounts have independent libraries. Sync before editing on another device. Simultaneous edits are not merged and conflicting saves are refused. Save ZIPs before resolving conflicts.

**Pause backups** stops automatic uploads for this device and book. Signing out leaves local copies. Deleting locally does not delete remote copies, and syncing can restore them. Supabase data retention and quota depend on your project. Keep independent copies of the audio and manuscripts.

### Backup and recovery

After each visit use **Backups → Download backup** and keep the ZIP somewhere private outside the browser. The ZIP includes the selected book’s recordings and saved transcripts. A Word export alone does not include audio. On supported devices you can also share a ZIP using the system share sheet.

To move stories to a new device, create or open the destination book and choose **Backups → Restore ZIP**. Older Papa Stories ZIPs still work. Existing chapters are skipped, so restore the newest backup first. Confirm that audio plays and transcripts are present before deleting any originals or clearing site data. Previous external copies are untouched.

### Development

Edit the shared public/ UI and pages/ browser code. Run `npm ci --ignore-scripts` then `npm run build` with Node 22+ and commit the resulting docs/ files along with source changes. Run `npm test` for site checks, simulated upload recovery and PostgreSQL row access tests. Preview with `python -m http.server 4173 --bind 127.0.0.1 --directory docs`. The Python server below is an independent alternative and has separate storage.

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
