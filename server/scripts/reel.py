"""Prints an Instagram reel's caption and speech transcript as JSON. Usage: reel.py <url>"""

import json
import os
import sys
import tempfile

MAX_SECONDS = 15 * 60
MAX_BYTES = 200 * 1024 * 1024


def transcribe(path):
    from faster_whisper import WhisperModel

    model = WhisperModel(
        os.environ.get("WHISPER_MODEL") or "small",
        device="cpu",
        compute_type="int8",
        download_root=os.environ.get("WHISPER_DIR") or None,
    )
    segments, _ = model.transcribe(path, vad_filter=True)
    return " ".join(s.text.strip() for s in segments).strip()


def read(url):
    import yt_dlp

    with tempfile.TemporaryDirectory() as work:
        options = {
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "logtostderr": True,
            "noplaylist": True,
            "ignore_no_formats_error": True,  # photo posts still have a caption
            "format": "bestaudio/best",
            "outtmpl": os.path.join(work, "media.%(ext)s"),
            "max_filesize": MAX_BYTES,
            "socket_timeout": 30,
        }
        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=False)
            if info.get("formats") and (info.get("duration") or 0) <= MAX_SECONDS:
                ydl.process_ie_result(info, download=True)
        files = [os.path.join(work, name) for name in os.listdir(work)]
        return {
            "uploader": info.get("uploader"),
            "caption": info.get("description"),
            "transcript": transcribe(files[0]) if files else None,
            "thumbnail": info.get("thumbnail"),
        }


if __name__ == "__main__":
    try:
        print(json.dumps(read(sys.argv[1])))
    except Exception as error:  # reported to the server as JSON
        print(json.dumps({"error": str(error)}))
        sys.exit(1)
