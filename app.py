import json
import logging
import os
from datetime import datetime, timezone
from functools import cache
from io import BytesIO
from pathlib import Path
from threading import Lock
from uuid import UUID, uuid4

from docx import Document
from fastapi import BackgroundTasks, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

app = FastAPI(docs_url=None, redoc_url=None)
data = Path(os.getenv("STORY_DIR", "private"))
data.mkdir(mode=0o700, exist_ok=True)
writing = Lock()
processing = Lock()


@app.middleware("http")
async def protect(request: Request, call_next):
    if request.method not in ("GET", "HEAD") and request.headers.get("X-Papa") != "1":
        return Response(status_code=403)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    return response


def read(key):
    try:
        return json.loads((data / f"{key}.json").read_text())
    except FileNotFoundError:
        raise HTTPException(404, "Chapter no longer available.")


def save(story):
    path = data / (story["id"] + ".json")
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(story))
    tmp.replace(path)
    return story


# A restarted single-worker server can retry unfinished recordings.
for path in data.glob("*.json"):
    item = read(path.stem)
    if item["status"] == "processing":
        save(dict(item, status="failed"))


@cache
def model():
    from faster_whisper import WhisperModel
    return WhisperModel(".model", device="cpu", compute_type="int8", cpu_threads=4)


def transcribe(key):
    with processing:
        audio = data / f"{key}.audio"
        if not audio.exists():
            return
        try:
            segments, info = model().transcribe(str(audio), language="en", vad_filter=True,
                                                condition_on_previous_text=False)
            paragraphs, words = [], []
            for segment in segments:
                words.extend(segment.text.split())
                if len(words) >= 85 and words[-1].endswith((".", "!", "?")):
                    paragraphs.append(" ".join(words))
                    words = []
            if words:
                paragraphs.append(" ".join(words))
            patch = dict(text="\n\n".join(paragraphs), duration=round(info.duration),
                         status="ready" if paragraphs else "empty")
        except Exception:
            logging.exception("Transcription failed for %s", key)
            patch = dict(status="failed")
        with writing:
            if audio.exists():
                save(dict(read(key), **patch))


@app.get("/api/stories")
def stories():
    with writing:
        return sorted((read(p.stem) for p in data.glob("*.json")),
                      key=lambda s: s["created"], reverse=True)


@app.post("/api/stories")
async def create(request: Request, tasks: BackgroundTasks, title: str, cover: int = 0):
    mime = request.headers.get("content-type", "").split(";")[0]
    if mime not in ("audio/webm", "audio/ogg", "audio/mpeg", "audio/mp4", "audio/wav",
                    "audio/x-wav", "audio/x-m4a", "audio/aac", "video/mp4", "video/webm"):
        raise HTTPException(415, "Please use WebM, MP3, M4A, WAV, MP4, AAC or Ogg audio.")
    key = str(uuid4())
    audio = data / f"{key}.audio"
    try:
        with audio.open("xb") as f:
            async for chunk in request.stream():
                if f.tell() + len(chunk) > 250 * 1024**2:
                    raise HTTPException(413, "Please choose a recording under 250 MB.")
                f.write(chunk)
            if not f.tell():
                raise HTTPException(400, "No audio received.")
        story = save(dict(id=key, created=datetime.now(timezone.utc).isoformat(),
                          title=title.strip()[:200] or "Coffee with Papa", mime=mime,
                          text="", status="processing", duration=0, cover=cover % 4))
    except BaseException:
        audio.unlink(missing_ok=True)
        raise
    tasks.add_task(transcribe, key)
    return story


@app.get("/api/stories/{key}/audio")
def recording(key: UUID):
    return FileResponse(data / f"{key}.audio", media_type=read(key)["mime"])


class Chapter(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    text: str


@app.put("/api/stories/{key}")
def edit(key: UUID, changes: Chapter):
    with writing:
        story = read(key)
        if story["status"] == "processing":
            raise HTTPException(409, "Transcription still in progress.")
        return save(dict(story, **changes.model_dump(), status="ready" if changes.text.strip() else "empty"))


@app.post("/api/stories/{key}/retry")
def retry(key: UUID, tasks: BackgroundTasks):
    with writing:
        story = read(key)
        if story["text"] or story["status"] == "processing":
            raise HTTPException(409, "This chapter already has a transcript or is processing.")
        tasks.add_task(transcribe, key)
        return save(dict(story, status="processing"))


@app.delete("/api/stories/{key}")
def delete(key: UUID):
    with writing:
        read(key)
        (data / f"{key}.json").unlink()
        (data / f"{key}.audio").unlink(missing_ok=True)
    return {"deleted": True}


@app.get("/api/book")
def export():
    chapters = list(reversed(stories()))
    if not chapters or any(s["status"] != "ready" for s in chapters):
        raise HTTPException(409, "Complete all transcripts before exporting.")
    book = Document()
    book.add_heading("Papa’s Stories", 0)
    for i, story in enumerate(chapters, 1):
        book.add_page_break()
        book.add_paragraph(f"Chapter {i}")
        book.add_heading(story["title"], 1)
        for paragraph in story["text"].split("\n\n"):
            book.add_paragraph(paragraph)
    output = BytesIO()
    book.save(output)
    return Response(output.getvalue(),
                    media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Content-Disposition": "attachment; filename=Papa-Stories.docx"})


@app.get("/font/{family}")
def font(family: str):
    if family not in ("dm-sans", "lora"):
        raise HTTPException(404)
    return FileResponse(f".model/{family}-latin-wght-normal.woff2")


app.mount("/icons", StaticFiles(directory="node_modules/lucide-static/icons"))
app.mount("/", StaticFiles(directory="public", html=True))
