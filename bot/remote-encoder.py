#!/usr/bin/env python3
"""Forced SSH command for remote FFmpeg encoding. No shell or forwarding."""
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile

ROOT = Path(os.environ.get("VIDEO_ENCODER_DIR", "/var/lib/dr-markaryan/encoder"))
MAX_SOURCE = 2_000_000_000
MAX_ASSET = {
    "video.mp4": 2_000_000_000,
    "preview.jpg": 10_000_000,
    "poster.webp": 10_000_000,
    "poster-blurred.webp": 10_000_000,
}
FFMPEG_TIMEOUT = 30 * 60


def require(condition, message="INVALID_REQUEST"):
    if not condition:
        raise ValueError(message)


def validate_id(value):
    require(re.fullmatch(r"[a-f0-9]{16}", value) is not None)


def run(args, timeout=FFMPEG_TIMEOUT):
    result = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    require(result.returncode == 0, "ENCODE_FAILED")
    return result


def probe(filename):
    result = run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", filename], timeout=30)
    data = json.loads(result.stdout)
    stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    duration = float(data.get("format", {}).get("duration") or stream.get("duration") or 0)
    require(stream and stream.get("width") and stream.get("height"), "INVALID_VIDEO")
    require(0 < duration <= 7200, "INVALID_DURATION")
    require(stream["width"] <= 8192 and stream["height"] <= 8192, "INVALID_DIMENSIONS")
    return {"width": stream["width"], "height": stream["height"], "duration": duration}


def encode(source, directory):
    directory.mkdir(mode=0o750, parents=True, exist_ok=True)
    output = directory / "video.mp4"
    run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(source),
         "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1",
         "-vf", "scale=w='min(1080,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
         "-r", "30", "-c:v", "libx264", "-threads", "1", "-preset", "fast", "-crf", "23", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(output)])
    metadata = probe(str(output))
    ss = min(0.5, metadata["duration"] / 2)
    preview = directory / "preview.jpg"
    run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-ss", str(ss), "-i", str(output), "-frames:v", "1",
         "-vf", "scale=640:-2", str(preview)])
    try:
        from PIL import Image, ImageFilter
        im = Image.open(preview)
        im.save(directory / "poster.webp", "WEBP", quality=80, method=6)
        im.filter(ImageFilter.GaussianBlur(radius=30)).save(directory / "poster-blurred.webp", "WEBP", quality=70, method=6)
    except ImportError:
        run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(preview),
             "-q:v", "80", str(directory / "poster.webp")])
        run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(preview), "-vf", "gblur=sigma=30",
             "-q:v", "70", str(directory / "poster-blurred.webp")])
    return metadata


def sha256_file(filename):
    digest = hashlib.sha256()
    with open(filename, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def receive_source(video_id, expected_size, expected_sha):
    directory = ROOT / video_id
    directory.mkdir(mode=0o750, parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".source-", dir=directory)
    try:
        digest = hashlib.sha256()
        remaining = expected_size
        with os.fdopen(fd, "wb") as target:
            while remaining:
                chunk = sys.stdin.buffer.read(min(1024 * 1024, remaining))
                require(bool(chunk), "INCOMPLETE_UPLOAD")
                remaining -= len(chunk)
                digest.update(chunk)
                target.write(chunk)
            require(not sys.stdin.buffer.read(1), "EXCESS_UPLOAD")
            target.flush()
            os.fsync(target.fileno())
            os.fchmod(target.fileno(), 0o640)
        require(digest.hexdigest() == expected_sha, "CHECKSUM_MISMATCH")
        os.replace(temporary, directory / "source")
    finally:
        Path(temporary).unlink(missing_ok=True)
    return directory / "source"


def main():
    args = shlex.split(os.environ.get("SSH_ORIGINAL_COMMAND", ""))
    require(len(args) >= 2 and args[0] == "edjo-encode")
    operation = args[1]

    if operation == "health" and len(args) == 2:
        versions = {}
        for binary in ("ffmpeg", "ffprobe"):
            try:
                versions[binary] = subprocess.run([binary, "-version"], capture_output=True, text=True, timeout=5).stdout.splitlines()[0]
            except Exception:
                versions[binary] = None
        return {"ok": True, "protocol": 1, "versions": versions}

    require(operation in ("encode", "fetch", "cleanup"))
    require(len(args) >= 3)
    video_id = args[2]
    validate_id(video_id)
    directory = ROOT / video_id

    if operation == "encode":
        require(len(args) == 5)
        size_string, expected_sha = args[3:5]
        require(size_string.isdecimal())
        size = int(size_string)
        require(0 < size <= MAX_SOURCE and re.fullmatch(r"[a-f0-9]{64}", expected_sha) is not None)
        disk = os.statvfs(ROOT)
        require(disk.f_bavail * disk.f_frsize > size * 3 + 256_000_000, "DISK_LOW")
        source = receive_source(video_id, size, expected_sha)
        metadata = encode(source, directory)
        os.unlink(source)
        assets = {}
        for name in MAX_ASSET:
            filename = directory / name
            if filename.is_file():
                assets[name] = {"sha": sha256_file(filename), "size": filename.stat().st_size}
        return {"ok": True, "metadata": metadata, "assets": assets}

    if operation == "fetch":
        require(len(args) == 4)
        asset = args[3]
        require(asset in MAX_ASSET)
        filename = directory / asset
        require(filename.is_file() and filename.stat().st_size <= MAX_ASSET[asset])
        with filename.open("rb") as source:
            import shutil
            shutil.copyfileobj(source, sys.stdout.buffer)
        return None

    if operation == "cleanup":
        require(len(args) == 3)
        if directory.is_dir():
            for child in directory.iterdir():
                child.unlink()
            directory.rmdir()
        return {"ok": True}


if __name__ == "__main__":
    os.umask(0o027)
    try:
        result = main()
        if result is not None:
            print(json.dumps(result))
    except Exception:
        print(json.dumps({"ok": False, "error": "ENCODER_REJECTED"}))
        sys.exit(1)
