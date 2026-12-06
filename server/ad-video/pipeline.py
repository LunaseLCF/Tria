#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AI Job Search -- automated product-demo ad video pipeline.

Stages:
  1. Screenshot the REAL running app with Playwright (system Chrome/Edge).
  2. narrate each scene with edge-tts (free, online) -> mp3.
  3. Compose each scene: still image + headline + subtitle + narration -> mp4.
  4. Concatenate all scenes into one 16:9 product explainer video.

Communicates with the Node server through a JSON config file (argv[1]) and
emits machine-readable progress lines on stdout:
  PROGRESS {"pct": 42, "stage": "Recording screens", "detail": "..."}
  DONE {"output": "absolute/path.mp4", "duration": 42.3}
  ERROR {"message": "..."}
"""

import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import textwrap

FONT = "C\\:/Windows/Fonts/msyh.ttc"   # escaped for ffmpeg filtergraph
CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]


def emit(kind, payload):
    print(f"{kind} {json.dumps(payload, ensure_ascii=False)}", flush=True)


def progress(pct, stage, detail=""):
    emit("PROGRESS", {"pct": int(pct), "stage": stage, "detail": detail})


# --------------------------------------------------------------------------
# Default scenes -- derived from an analysis of the app's real feature set
# (README.md) and its profile data. Node may override with its own scenes.
# --------------------------------------------------------------------------
DEFAULT_SCENES = [
    {"type": "hook", "stat": "100 → 4", "caption": "每投出 100 份简历，平均只有 4 份换来回复",
     "voice": "每投出一百份简历，平均只有四份能换来回复。问题，可能不在你，而在方法。"},
    {"type": "title", "title": "AI Job Search", "caption": "你的 AI 智能求职助手",
     "voice": "今天，认识 AI Job Search——把搜职位、匹配、投递、面试，一站式交给 AI。"},
    {"type": "shot", "page": "search", "title": "实时职位搜索", "caption": "RemoteOK · Arbeitnow · 自定义站点",
     "voice": "实时抓取全球职位，按国家、城市和技能智能筛选，好机会不再错过。"},
    {"type": "shot", "page": "evaluate", "title": "智能匹配度评分", "caption": "让每一份投递都更有把握",
     "voice": "根据你的经验、技能与目标公司自动打分，优先投递最合适的岗位。"},
    {"type": "shot", "page": "cvdoctor", "title": "AI 简历增强", "caption": "一句一句，帮你改得更出彩",
     "voice": "AI 逐条重写你的经历与技能，前后对比一目了然，简历瞬间更有分量。"},
    {"type": "shot", "page": "tracker", "title": "投递全流程追踪", "caption": "草稿 → 面试 → Offer",
     "voice": "从草稿、投递、面试到录用，完整追踪每个进度，再也不会忘记跟进。"},
    {"type": "shot", "page": "interview", "title": "AI 面试准备", "caption": "STAR 案例 · 高频问题 · 话术要点",
     "voice": "AI 帮你预测面试问题，生成 STAR 案例和回答要点，从容应对每一场面试。"},
    {"type": "shot", "page": "salary", "title": "薪资行情查询", "caption": "亚太市场薪酬基准",
     "voice": "模糊搜索公司，查询亚太地区薪资基准，谈薪时心里更有底。"},
    {"type": "cta", "title": "现在就开始", "caption": "AI Job Search · 让求职更聪明",
     "voice": "搜索、匹配、简历、面试，一个工作台全部搞定。现在就开始，让 AI 助你拿到心仪的 Offer。"},
]


def find_chrome():
    for c in CHROME_CANDIDATES:
        if c and os.path.exists(c):
            return c
    return None


def run(cmd, cwd, capture=False):
    """Run a subprocess; raise with useful stderr on failure."""
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"Command failed: {' '.join(cmd[:4])}...\n{(r.stderr or '')[-800:]}")
    return r


def ffprobe_duration(path, cwd):
    r = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", os.path.basename(path)],
        cwd=cwd, capture_output=True, text=True,
    )
    try:
        return float((r.stdout or "0").strip().splitlines()[0])
    except Exception:
        return 5.0


def wrap_cn(text, width=18):
    """Hard-wrap CJK text so drawtext lines stay inside the frame."""
    lines = []
    for para in str(text).split("\n"):
        if not para:
            lines.append("")
            continue
        while len(para) > width:
            cut = width
            for ch in "，。！？、；：,.!?;: ":
                p = para.rfind(ch, 0, width + 1)
                if p > width // 2:
                    cut = p + 1
                    break
            lines.append(para[:cut])
            para = para[cut:]
        lines.append(para)
    return "\n".join(lines)


def write_text(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


# --------------------------------------------------------------------------
# Stage 1: screenshots of the real app
# --------------------------------------------------------------------------
def capture_screens(config, workdir, scenes, orientation="landscape"):
    pages = sorted({s["page"] for s in scenes if s.get("type") == "shot" and s.get("page")})
    if not pages:
        return {}
    chrome = find_chrome()
    if not chrome:
        raise RuntimeError("Neither Chrome nor Edge was found on this machine.")

    from playwright.sync_api import sync_playwright

    shots = {}
    base = config["baseUrl"].rstrip("/")
    # Always capture at desktop width so the sidebar nav is present and reliable
    # to click. For portrait output the still is cropped-to-fill later in
    # compose_scene, so a phone-width viewport is NOT needed (it breaks nav).
    if "viewport" in config:
        viewport = config["viewport"]
    else:
        viewport = {"width": 1280, "height": 720}
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=chrome, headless=True, args=["--no-sandbox", "--disable-gpu"])
        ctx = browser.new_context(viewport=viewport, device_scale_factor=1)
        if config.get("sid"):
            ctx.add_cookies([{"name": "sid", "value": config["sid"], "url": base}])
        page = ctx.new_page()
        try:
            page.goto(base + "/", wait_until="domcontentloaded", timeout=20000)
            page.wait_for_timeout(1200)
        except Exception as e:
            progress(20, "Recording screens", f"Navigation warning: {str(e)[:80]}")

        for i, name in enumerate(pages):
            try:
                if name != "dashboard":
                    page.click(f'.nav-item[data-page="{name}"]', timeout=6000)
                    page.wait_for_timeout(1100)
                else:
                    page.wait_for_timeout(500)
                out = os.path.join(workdir, f"shot_{name}.png")
                page.screenshot(path=out, full_page=False)
                shots[name] = out
                progress(18 + int(24 * (i + 1) / len(pages)), "Recording screens", f"Captured: {name}")
            except Exception as e:
                progress(18 + int(24 * (i + 1) / len(pages)), "Recording screens", f"Skipped {name}: {str(e)[:60]}")
        browser.close()
    return shots


# --------------------------------------------------------------------------
# Stage 2: narration
# --------------------------------------------------------------------------
async def synthesize_all(scenes, workdir, voice):
    import edge_tts
    jobs = []
    for i, s in enumerate(scenes):
        text = s.get("voice", "")
        if not text:
            continue
        out = os.path.join(workdir, f"voice_{i:02d}.mp3")
        jobs.append(edge_tts.Communicate(text, voice).save(out))
    if jobs:
        await asyncio.gather(*jobs)
    return [os.path.join(workdir, f"voice_{i:02d}.mp3") for i, s in enumerate(scenes) if s.get("voice")]


# --------------------------------------------------------------------------
# Stage 3: background card + composed scene
# --------------------------------------------------------------------------
def _card_dims(orientation):
    return (720, 1280) if orientation == "portrait" else (1280, 720)


def make_card(workdir, name, title, caption, kind="title", stat="", orientation="landscape"):
    """Generate a branded still (title / pain / hook / CTA card) as PNG."""
    out = os.path.join(workdir, f"card_{name}.png")
    W, H = _card_dims(orientation)
    portrait = orientation == "portrait"
    size = f"{W}x{H}"

    if kind == "hook":
        # Attention-grabbing opener: a huge stat number for the first 3 seconds.
        write_text(os.path.join(workdir, f"card_{name}_stat.txt"), stat or "100 → 4")
        write_text(os.path.join(workdir, f"card_{name}_sub.txt"), wrap_cn(caption, 14 if portrait else 30))
        stat_size = 150 if portrait else 168
        sub_size = 34 if portrait else 40
        stat_dy = "-60" if portrait else "-80"
        sub_dy = "+70" if portrait else "+90"
        vf = (
            f"drawtext=fontfile='{FONT}':textfile=card_{name}_stat.txt:fontcolor=0xff5470:"
            f"fontsize={stat_size}:x=(w-text_w)/2:y=(h-text_h)/2{stat_dy},"
            f"drawtext=fontfile='{FONT}':textfile=card_{name}_sub.txt:fontcolor=white:"
            f"fontsize={sub_size}:x=(w-text_w)/2:y=(h-text_h)/2{sub_dy}:box=1:boxcolor=black@0.3:boxborderw=18"
        )
        run(["ffmpeg", "-y", "-f", "lavfi", "-i", f"color=c=0x140409:s={size}:d=1",
             "-vf", vf, "-frames:v", "1", "-update", "1", os.path.basename(out)], cwd=workdir)
        return out

    write_text(os.path.join(workdir, f"card_{name}_title.txt"), wrap_cn(title, 12 if portrait else 22))
    write_text(os.path.join(workdir, f"card_{name}_sub.txt"), wrap_cn(caption, 16 if portrait else 28))
    color = "0x0b1029" if kind != "cta" else "0x071a2e"
    tsize = 58 if portrait else 76
    ssize = 32 if portrait else 36
    ty = "-50" if portrait else "-70"
    sy = "+60" if portrait else "+70"
    vf = (
        f"drawtext=fontfile='{FONT}':textfile=card_{name}_title.txt:fontcolor=0x5eead4:"
        f"fontsize={tsize}:x=(w-text_w)/2:y=(h-text_h)/2{ty}:box=1:boxcolor=black@0.25:boxborderw=24,"
        f"drawtext=fontfile='{FONT}':textfile=card_{name}_sub.txt:fontcolor=0xcbd5e1:"
        f"fontsize={ssize}:x=(w-text_w)/2:y=(h-text_h)/2{sy}"
    )
    run(["ffmpeg", "-y", "-f", "lavfi", "-i", f"color=c={color}:s={size}:d=1",
         "-vf", vf, "-frames:v", "1", "-update", "1", os.path.basename(out)], cwd=workdir)
    return out


def compose_scene(workdir, idx, image, title, caption, voice_path, shots, total, is_shot=False, orientation="landscape"):
    seg = os.path.join(workdir, f"seg_{idx:02d}.mp4")
    portrait = orientation == "portrait"
    W, H = _card_dims(orientation)
    cap_wrap = 14 if portrait else 24
    ttl_wrap = 12 if portrait else 26
    write_text(os.path.join(workdir, f"cap_{idx:02d}.txt"), wrap_cn(caption, cap_wrap))
    write_text(os.path.join(workdir, f"ttl_{idx:02d}.txt"), wrap_cn(title, ttl_wrap))

    if is_shot and portrait:
        # Full-width desktop UI, scaled up and centered in the upper part of the
        # 9:16 frame. Sides crop slightly (16:9 -> 720x540) so the interface
        # stays prominent instead of leaving large empty bars. Title sits in
        # the top band; subtitle + CTA fill the dark navy panel below.
        filters = [f"scale={W}:540:force_original_aspect_ratio=increase,crop={W}:540,"
                   f"pad={W}:{H}:0:96:color=0x0b1029"]
    else:
        filters = [f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=0x050718"]
    if is_shot:
        # Real UI capture: scene title in a top band, subtitle in a bottom band,
        # so neither collides with the app's own heading.
        ttl_size = 40 if portrait else 38
        cap_size = 36 if portrait else 32
        filters.append(
            f"drawtext=fontfile='{FONT}':textfile=ttl_{idx:02d}.txt:fontcolor=0x5eead4:fontsize={ttl_size}:"
            "x=(w-text_w)/2:y=22:box=1:boxcolor=black@0.85:boxborderw=14"
        )
        if portrait:
            # Subtitle centered in the bottom dark panel (UI ends at ~497).
            cap_y = 860
            cta_txt = os.path.join(workdir, f"cta_{idx:02d}.txt")
            write_text(cta_txt, "AI Job Search · 让求职更聪明")
            filters.append(
                f"drawtext=fontfile='{FONT}':textfile=cap_{idx:02d}.txt:fontcolor=white:fontsize={cap_size}:"
                f"x=(w-text_w)/2:y={cap_y}:box=1:boxcolor=black@0.3:boxborderw=14"
            )
            filters.append(
                f"drawtext=fontfile='{FONT}':textfile={os.path.basename(cta_txt)}:fontcolor=0x5eead4:"
                f"fontsize=28:x=(w-text_w)/2:y=1180"
            )
        else:
            foot_h = 92
            filters.append(f"drawbox=x=0:y=h-{foot_h}:w=iw:h={foot_h}:color=black@0.82:t=fill")
            filters.append(
                f"drawtext=fontfile='{FONT}':textfile=cap_{idx:02d}.txt:fontcolor=white:fontsize={cap_size}:"
                f"x=(w-text_w)/2:y=h-{foot_h//2}"
            )
    vf = ",".join(filters)

    cmd = ["ffmpeg", "-y", "-loop", "1", "-framerate", "25", "-i", os.path.basename(image)]
    if voice_path and os.path.exists(voice_path):
        cmd += ["-i", os.path.basename(voice_path)]
        cmd += ["-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage",
                "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
                "-shortest", "-movflags", "+faststart", os.path.basename(seg)]
    else:
        cmd += ["-vf", vf, "-t", "5", "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage",
                "-crf", "23", "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", os.path.basename(seg)]
    run(cmd, cwd=workdir)
    dur = ffprobe_duration(seg, workdir)
    progress(70 + int(22 * (idx + 1) / max(total, 1)), "Composing video", f"Scene {idx+1}/{total} ready ({dur:.1f}s)")
    return seg, dur


def concat_segments(workdir, segments, output):
    listfile = os.path.join(workdir, "concat.txt")
    with open(listfile, "w", encoding="utf-8") as f:
        for seg in segments:
            f.write(f"file '{os.path.basename(seg)}'\n")
    run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", "concat.txt",
         "-c", "copy", "-movflags", "+faststart", os.path.basename(output)], cwd=workdir)
    # Re-encode to guarantee uniform timestamps / browser-friendly playback.
    final_tmp = os.path.join(workdir, "final_reencoded.mp4")
    run(["ffmpeg", "-y", "-i", os.path.basename(output), "-c:v", "libx264", "-preset", "veryfast",
         "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
         "-movflags", "+faststart", os.path.basename(final_tmp)], cwd=workdir)
    shutil.copyfile(final_tmp, output)
    return ffprobe_duration(output, workdir)


# --------------------------------------------------------------------------
def main():
    if len(sys.argv) < 2:
        emit("ERROR", {"message": "Usage: pipeline.py <config.json>"})
        sys.exit(2)
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        config = json.load(f)

    workdir = config["workDir"]
    os.makedirs(workdir, exist_ok=True)
    scenes = config.get("scenes") or DEFAULT_SCENES
    language = config.get("language", "cn")
    voice = config.get("voice") or ("zh-CN-XiaoxiaoNeural" if language == "cn" else "en-US-JennyNeural")
    orientation = config.get("orientation", "landscape")
    output = config["output"]

    try:
        progress(5, "Analyzing app", "Reading features and profile data")
        progress(14, "Analyzing app", f"Planned {len(scenes)} scenes")

        shots = capture_screens(config, workdir, scenes, orientation=orientation)
        progress(43, "Narration", "Generating voiceover")

        try:
            asyncio.run(synthesize_all(scenes, workdir, voice))
        except Exception as e:
            progress(45, "Narration", f"TTS unavailable, will use silent scenes: {str(e)[:80]}")

        progress(68, "Composing video", "Building scenes")
        segments = []
        for i, s in enumerate(scenes):
            stype = s.get("type")
            if stype == "shot":
                image = shots.get(s.get("page"))
                if not image:
                    image = make_card(workdir, f"missing_{i}", s.get("title", "AI Job Search"),
                                      s.get("caption", ""), kind="title", orientation=orientation)
            else:
                image = make_card(workdir, f"{stype}_{i}", s.get("title", ""), s.get("caption", ""),
                                  kind=stype, stat=s.get("stat", ""), orientation=orientation)
            voice_path = os.path.join(workdir, f"voice_{i:02d}.mp3")
            if not os.path.exists(voice_path):
                voice_path = None
            seg, _ = compose_scene(workdir, i, image, s.get("title", ""), s.get("caption", ""),
                                   voice_path, shots, len(scenes), is_shot=(stype == "shot"),
                                   orientation=orientation)
            segments.append(seg)

        progress(93, "Finalizing", "Joining scenes")
        duration = concat_segments(workdir, segments, output)
        progress(99, "Finalizing", "Done")
        emit("DONE", {"output": output, "duration": round(duration, 1)})
    except Exception as e:
        emit("ERROR", {"message": str(e)})
        sys.exit(1)


if __name__ == "__main__":
    main()
