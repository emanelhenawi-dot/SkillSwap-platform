"""
Objective audio / video / transcript checks for the admin review queue.
Decision support only: it never accepts or rejects anything.
Needs ffmpeg + ffprobe on PATH, plus numpy.
"""
import ipaddress
import json
import re
import socket
import subprocess
import urllib.error
import urllib.request
from datetime import datetime, timezone
from urllib.parse import urljoin, urlparse

import numpy as np

# ---- thresholds (heuristics: tune them after looking at real videos) ----
MIN_HEIGHT_WARN, MIN_HEIGHT_BAD = 480, 360
MIN_FPS = 15
QUIET_WARN_DB, QUIET_BAD_DB = -30.0, -40.0
SILENCE_WARN, SILENCE_BAD = 0.35, 0.60
DARK_BELOW, BRIGHT_ABOVE, LOW_CONTRAST_BELOW = 45, 215, 20
BLURRY_BELOW = 25
DURATION_TOLERANCE = 0.10
WPM_LOW, WPM_HIGH = 50, 250

AUDIO_POINTS = (0.10, 0.45, 0.80)
AUDIO_WINDOW_SEC = 30
FRAME_POINTS = (0.05, 0.25, 0.50, 0.75, 0.95)
FRAME_W, FRAME_H = 640, 360
REMOTE_PROTOCOLS = "https,tls,tcp,crypto"
MAX_REDIRECTS = 3


# ---------------------------------------------------------------- safety
def _assert_public_host(host: str) -> None:
    for info in socket.getaddrinfo(host, None):
        if not ipaddress.ip_address(info[4][0]).is_global:
            raise ValueError("URL points to a non-public address")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def resolve_public_url(url: str) -> str:
    """Follows redirects by hand so every hop is checked before ffmpeg touches it."""
    opener = urllib.request.build_opener(_NoRedirect)
    for _ in range(MAX_REDIRECTS + 1):
        parsed = urlparse(url)
        if parsed.scheme != "https" or not parsed.hostname:
            raise ValueError("Only https URLs are allowed")
        _assert_public_host(parsed.hostname)
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "SkillSwapAnalyzer/1.0"})
        try:
            with opener.open(req, timeout=8):
                return url
        except urllib.error.HTTPError as e:
            location = e.headers.get("Location")
            if e.code in (301, 302, 303, 307, 308) and location:
                url = urljoin(url, location)
                continue
            if e.code in (403, 405):  # HEAD refused; ffmpeg will use GET
                return url
            raise
    raise ValueError("Too many redirects")


# ---------------------------------------------------------------- ffmpeg helpers
def _run(cmd, timeout):
    return subprocess.run(cmd, capture_output=True, timeout=timeout)


def _wl(remote: bool) -> str:
    return REMOTE_PROTOCOLS if remote else "file"


def probe(src: str, remote: bool) -> dict:
    cmd = ["ffprobe", "-v", "error", "-protocol_whitelist", _wl(remote), "-print_format", "json",
           "-show_format", "-show_streams", src]
    out = _run(cmd, 30)
    if out.returncode != 0:
        raise RuntimeError("ffprobe could not read the media")
    data = json.loads(out.stdout or b"{}")
    video = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    audio = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    fps = None
    if video and video.get("r_frame_rate") and "/" in video["r_frame_rate"]:
        n, d = video["r_frame_rate"].split("/")
        fps = round(float(n) / float(d), 2) if float(d) else None
    duration = float(data.get("format", {}).get("duration") or 0) or None
    return {
        "duration_sec": duration,
        "width": video.get("width") if video else None,
        "height": video.get("height") if video else None,
        "fps": fps,
        "video_codec": video.get("codec_name") if video else None,
        "has_audio": audio is not None,
        "audio_codec": audio.get("codec_name") if audio else None,
    }


def audio_window(src: str, start: float, length: float, remote: bool) -> dict:
    cmd = ["ffmpeg", "-nostdin", "-hide_banner", "-protocol_whitelist", _wl(remote),
           "-ss", f"{start:.2f}", "-t", f"{length:.2f}", "-i", src, "-vn",
           "-af", "volumedetect,silencedetect=noise=-40dB:d=1.5", "-f", "null", "-"]
    text = _run(cmd, 60).stderr.decode("utf-8", "ignore")
    mean = re.search(r"mean_volume:\s*(-?[\d.]+) dB", text)
    peak = re.search(r"max_volume:\s*(-?[\d.]+) dB", text)
    starts = [float(x) for x in re.findall(r"silence_start:\s*(-?[\d.]+)", text)]
    durations = [float(x) for x in re.findall(r"silence_duration:\s*([\d.]+)", text)]
    silence = sum(durations)
    if len(starts) > len(durations):  # silence ran until the end of the window
        silence += max(0.0, length - max(0.0, starts[-1]))
    return {
        "mean_db": float(mean.group(1)) if mean else -91.0,   # no match = digital silence
        "max_db": float(peak.group(1)) if peak else -91.0,
        "silence_ratio": min(1.0, silence / length) if length else 0.0,
    }


def frame_stats(src: str, t: float, remote: bool):
    cmd = ["ffmpeg", "-nostdin", "-hide_banner", "-v", "error", "-protocol_whitelist", _wl(remote),
           "-ss", f"{t:.2f}", "-i", src, "-frames:v", "1",
           "-vf", f"scale={FRAME_W}:{FRAME_H},format=gray", "-f", "rawvideo", "-"]
    raw = _run(cmd, 45).stdout
    if len(raw) != FRAME_W * FRAME_H:
        return None
    a = np.frombuffer(raw, dtype=np.uint8).reshape(FRAME_H, FRAME_W).astype(np.float32)
    center = a[1:-1, 1:-1]
    lap = a[:-2, 1:-1] + a[2:, 1:-1] + a[1:-1, :-2] + a[1:-1, 2:] - 4 * center
    return {"brightness": float(a.mean()), "contrast": float(a.std()), "sharpness": float(lap.var())}


def analyze_media(src: str, remote: bool, declared_sec: int) -> dict:
    info = probe(src, remote)
    duration = info["duration_sec"] or float(declared_sec)

    audio = None
    if info["has_audio"]:
        length = min(AUDIO_WINDOW_SEC, duration)
        windows = []
        for frac in AUDIO_POINTS:
            start = max(0.0, min(duration * frac, duration - length))
            windows.append(audio_window(src, start, length, remote))
        audio = {
            "mean_db": round(float(np.mean([w["mean_db"] for w in windows])), 1),
            "max_db": round(float(max(w["max_db"] for w in windows)), 1),
            "silence_ratio": round(float(np.mean([w["silence_ratio"] for w in windows])), 3),
        }

    frames = []
    if info["height"]:
        for frac in FRAME_POINTS:
            s = frame_stats(src, max(0.0, min(duration * frac, duration - 0.5)), remote)
            if s:
                frames.append(s)
    picture = None
    if frames:
        picture = {k: round(float(np.median([f[k] for f in frames])), 1)
                   for k in ("brightness", "contrast", "sharpness")}
        picture["frames_checked"] = len(frames)

    return {**info, "audio": audio, "picture": picture}


# ---------------------------------------------------------------- youtube + transcript
def youtube_state(video_id: str):
    """'ok' | 'unavailable' | 'embed_blocked' | None (could not check)."""
    if not re.fullmatch(r"[\w-]{11}", video_id or ""):
        return "unavailable"
    url = ("https://www.youtube.com/oembed?format=json&url="
           f"https://www.youtube.com/watch?v={video_id}")
    try:
        with urllib.request.urlopen(url, timeout=6):
            return "ok"
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return "unavailable"
        if e.code in (401, 403):
            return "embed_blocked"
    except Exception:
        pass
    return None


def transcript_stats(text: str, declared_sec: int) -> dict:
    words = len(re.findall(r"\w+", text or ""))
    letters = re.findall(r"[^\W\d_]", text or "")
    arabic = sum(1 for c in letters if "\u0600" <= c <= "\u06FF")
    return {
        "words": words,
        "words_per_minute": round(words / (declared_sec / 60), 1) if declared_sec else None,
        "arabic_ratio": round(arabic / len(letters), 2) if letters else 0.0,
    }


# ---------------------------------------------------------------- scoring
def build_flags(source, media, tstats, language, declared_sec, yt_state):
    flags = []

    def add(code, level, value=None):
        flags.append({"code": code, "level": level, "value": value})

    if source == "youtube":
        add("YOUTUBE_NOT_ANALYZABLE", "info")
        if yt_state == "unavailable":
            add("YOUTUBE_UNAVAILABLE", "bad")
        elif yt_state == "embed_blocked":
            add("YOUTUBE_EMBED_BLOCKED", "bad")
    elif media:
        h = media.get("height")
        if h:
            if h < MIN_HEIGHT_BAD:
                add("LOW_RESOLUTION", "bad", h)
            elif h < MIN_HEIGHT_WARN:
                add("LOW_RESOLUTION", "warn", h)
        if media.get("fps") and media["fps"] < MIN_FPS:
            add("LOW_FPS", "warn", media["fps"])

        a = media.get("audio")
        if not media.get("has_audio"):
            add("NO_AUDIO", "bad")
        elif a:
            if a["mean_db"] < QUIET_BAD_DB:
                add("AUDIO_TOO_QUIET", "bad", a["mean_db"])
            elif a["mean_db"] < QUIET_WARN_DB:
                add("AUDIO_TOO_QUIET", "warn", a["mean_db"])
            if a["max_db"] >= -0.1 and a["mean_db"] > -12:
                add("AUDIO_CLIPPING", "warn", a["max_db"])
            if a["silence_ratio"] > SILENCE_BAD:
                add("MUCH_SILENCE", "bad", a["silence_ratio"])
            elif a["silence_ratio"] > SILENCE_WARN:
                add("MUCH_SILENCE", "warn", a["silence_ratio"])

        p = media.get("picture")
        if p:
            if p["brightness"] < DARK_BELOW:
                add("PICTURE_DARK", "warn", p["brightness"])
            elif p["brightness"] > BRIGHT_ABOVE:
                add("PICTURE_BRIGHT", "warn", p["brightness"])
            if p["contrast"] < LOW_CONTRAST_BELOW:
                add("LOW_CONTRAST", "warn", p["contrast"])
            if p["sharpness"] < BLURRY_BELOW:
                add("PICTURE_BLURRY", "warn", p["sharpness"])

        real = media.get("duration_sec")
        if real and declared_sec and abs(real - declared_sec) > max(30, declared_sec * DURATION_TOLERANCE):
            add("DURATION_MISMATCH", "bad", round(real))

    wpm = tstats.get("words_per_minute")
    if wpm is not None:
        if wpm < WPM_LOW:
            add("TRANSCRIPT_TOO_SHORT", "warn", wpm)
        elif wpm > WPM_HIGH:
            add("TRANSCRIPT_TOO_LONG", "warn", wpm)
    ratio = tstats.get("arabic_ratio", 0)
    if (language == "ar" and ratio < 0.5) or (language == "en" and ratio > 0.3):
        add("LANGUAGE_MISMATCH", "warn", ratio)
    return flags


def score_of(flags):
    score = 100
    for f in flags:
        score -= {"bad": 25, "warn": 10}.get(f["level"], 0)
    return max(0, score)


def analyze(provider, url, youtube_id, declared_duration_sec, language, transcript, _local_path=None):
    tstats = transcript_stats(transcript, declared_duration_sec)
    media, yt_state, note = None, None, None

    if provider == "youtube":
        yt_state = youtube_state(youtube_id or "")
    else:
        try:
            if _local_path:
                media = analyze_media(_local_path, False, declared_duration_sec)
            else:
                media = analyze_media(resolve_public_url(url or ""), True, declared_duration_sec)
        except subprocess.TimeoutExpired:
            note = "MEDIA_TIMEOUT"
        except Exception as e:
            print("media analysis error:", e)
            note = "MEDIA_UNREADABLE"

    flags = build_flags(provider, media, tstats, language, declared_duration_sec, yt_state)
    if note:
        flags.append({"code": note, "level": "bad", "value": None})
    score = score_of(flags)
    return {
        "analyzed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": provider,
        "media": media,
        "transcript": tstats,
        "flags": flags,
        "score": score,
        "verdict": "ok" if score >= 80 else "check" if score >= 55 else "poor",
    }