#!/usr/bin/env python3
"""Aria小猫咪 宣传物料：海报 + 宣传视频。

用法：
    uv run --with pillow --with numpy --with imageio-ffmpeg python promo/make.py poster
    uv run --with pillow --with numpy --with imageio-ffmpeg python promo/make.py video
"""
import os
import sys
import math
import subprocess

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ASSETS = os.path.join(ROOT, "assets")

W, H = 1920, 1080
TASKBAR = 72
FLOOR = H - TASKBAR

FONT_BOLD = "C:/Windows/Fonts/msyhbd.ttc"
FONT_REG = "C:/Windows/Fonts/msyh.ttc"

# 素材脚底线在整图高度的 91.8%
FOOT_RATIO = 0.918

WHITE = (255, 255, 255, 255)
DIM = (196, 207, 224, 235)
ACCENT = (255, 154, 92, 255)
INK = (16, 19, 26, 255)


def F(size, bold=True):
    return ImageFont.truetype(FONT_BOLD if bold else FONT_REG, size, index=0)


def blend(img, fn):
    """在透明图层上绘制再合成：Pillow 直接画到 RGBA 图上是替换像素，
    低 alpha 的浅色会被写成实色，所以所有半透明绘制都走这里。"""
    lay = Image.new("RGBA", img.size, (0, 0, 0, 0))
    fn(ImageDraw.Draw(lay))
    img.alpha_composite(lay)


# ---------------------------------------------------------------- 基础绘制
def add_glow(img, center, radius, color, alpha):
    cx, cy = center
    x0, y0 = max(0, cx - radius), max(0, cy - radius)
    x1, y1 = min(img.width, cx + radius), min(img.height, cy + radius)
    w, h = x1 - x0, y1 - y0
    if w <= 0 or h <= 0:
        return img
    yy, xx = np.mgrid[0:h, 0:w]
    d = np.sqrt((xx - (cx - x0)) ** 2 + (yy - (cy - y0)) ** 2) / float(radius)
    a = np.clip(1.0 - d, 0, 1) ** 2 * alpha
    ov = np.zeros((h, w, 4), np.uint8)
    ov[..., 0], ov[..., 1], ov[..., 2] = color
    ov[..., 3] = a.astype(np.uint8)
    img.alpha_composite(Image.fromarray(ov, "RGBA"), (x0, y0))
    return img


def background(night=0.0):
    top = np.array([21, 25, 35], np.float32)
    bot = np.array([10, 12, 18], np.float32)
    t = np.linspace(0, 1, H, dtype=np.float32)[:, None, None]
    arr = (top * (1 - t) + bot * t).astype(np.uint8)
    arr = np.repeat(arr, W, axis=1)
    img = Image.fromarray(arr, "RGB").convert("RGBA")
    img = add_glow(img, (1500, 170), 820, (255, 138, 61), 52)
    img = add_glow(img, (1750, 760), 620, (255, 96, 60), 26)
    img = add_glow(img, (250, 860), 780, (58, 108, 255), 34)
    if night > 0:
        img = Image.blend(img, Image.new("RGBA", (W, H), (5, 7, 11, 255)), night)
    return img


def draw_window(img, box, r=14):
    x0, y0, x1, y1 = box
    def f(d):
        d.rounded_rectangle(box, r, fill=(255, 255, 255, 12), outline=(255, 255, 255, 26), width=1)
        d.rounded_rectangle([x0, y0, x1, y0 + 40], r, fill=(255, 255, 255, 16))
        d.rectangle([x0 + 1, y0 + 26, x1 - 1, y0 + 40], fill=(255, 255, 255, 16))
        for i in range(3):
            bx = x1 - 84 + i * 24
            d.ellipse([bx, y0 + 15, bx + 10, y0 + 25], fill=(255, 255, 255, 52))
    blend(img, f)
    return img


def draw_taskbar(img, clock="14:05", alpha=232):
    y = FLOOR
    icons = [
        (86, 118, 152),
        (66, 126, 168),
        (196, 152, 70),
        (118, 98, 150),
        (86, 150, 120),
        (176, 106, 92),
    ]
    def f(d):
        d.rectangle([0, y, W, H], fill=(9, 11, 16, alpha))
        d.line([0, y, W, y], fill=(255, 255, 255, 26))
        n = len(icons)
        step = 58
        start = W // 2 - (n * step) // 2
        for i, c in enumerate(icons):
            bx = start + i * step
            d.rounded_rectangle([bx, y + 15, bx + 42, y + 57], 11, fill=c + (235,))
        for i in range(4):
            d.ellipse([W - 220 + i * 34, y + 30, W - 210 + i * 34, y + 40], fill=(255, 255, 255, 120))
        d.text((W - 142, y + 21), clock, font=F(26, False), fill=(236, 241, 250, 235))
    blend(img, f)


# ---------------------------------------------------------------- 猫的贴图
_cache = {}


def resize_rgba(im, size):
    """预乘 alpha 缩放，避免透明边缘出现黑边。"""
    a = np.asarray(im.convert("RGBA")).astype(np.float32)
    al = a[..., 3:4] / 255.0
    pm = np.concatenate([a[..., :3] * al, a[..., 3:4]], axis=2).astype(np.uint8)
    out = Image.fromarray(pm, "RGBA").resize(size, Image.LANCZOS)
    o = np.asarray(out).astype(np.float32)
    oa = o[..., 3:4] / 255.0
    safe = np.where(oa > 0.004, oa, 1.0)
    o[..., :3] = np.clip(o[..., :3] / safe, 0, 255)
    return Image.fromarray(o.astype(np.uint8), "RGBA")


def cat_img(name, height, flip=False):
    key = (name, height, flip)
    if key in _cache:
        return _cache[key]
    im = Image.open(os.path.join(ASSETS, name + ".png")).convert("RGBA")
    nw = max(1, int(im.width * height / im.height))
    nh = max(1, int(height))
    im = resize_rgba(im, (nw, nh))
    if flip:
        im = im.transpose(Image.FLIP_LEFT_RIGHT)
    _cache[key] = im
    return im


def paste_cat(base, name, foot_x, foot_y, height, flip=False, alpha=1.0):
    im = cat_img(name, height, flip)
    if alpha < 0.999:
        a = im.getchannel("A").point(lambda v: int(v * alpha))
        im = im.copy()
        im.putalpha(a)
    left = int(foot_x - im.width / 2)
    top = int(foot_y - height * FOOT_RATIO)
    base.alpha_composite(im, (left, top))
    return base


def draw_shadow(img, foot_x, foot_y, width, alpha=95):
    w2, h2 = width / 2, width * 0.16
    lay = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(lay).ellipse([foot_x - w2, foot_y - h2, foot_x + w2, foot_y + h2],
                                fill=(0, 0, 0, alpha))
    lay = lay.filter(ImageFilter.GaussianBlur(max(4, width * 0.045)))
    img.alpha_composite(lay)


def text_shadow(d, xy, s, font, fill, shadow=(0, 0, 0, 170), off=3):
    d.text((xy[0] + off, xy[1] + off), s, font=font, fill=shadow)
    d.text(xy, s, font=font, fill=fill)


def centered(d, y, s, font, fill, shadow=True):
    w = d.textlength(s, font=font)
    x = (W - w) / 2
    if shadow:
        text_shadow(d, (x, y), s, font, fill)
    else:
        d.text((x, y), s, font=font, fill=fill)
    return x


def fade_text(img, y, s, font, fill, k, shadow=True):
    """k=0..1 淡入（用 alpha 缩放实现）"""
    if k <= 0.01:
        return
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    a = int(255 * min(1.0, k))
    col = (fill[0], fill[1], fill[2], a)
    w = d.textlength(s, font=font)
    x = (W - w) / 2
    if shadow:
        d.text((x + 3, y + 3), s, font=font, fill=(0, 0, 0, int(a * 0.6)))
    d.text((x, y), s, font=font, fill=col)
    img.alpha_composite(layer)


def draw_butterfly(img, x, y, t, scale=1.0):
    flap = 0.55 + 0.45 * abs(math.sin(t * 16))
    s = 13 * scale
    def f(d):
        wing = (255, 214, 130, 235)
        wing2 = (255, 188, 96, 210)
        d.ellipse([x - s * flap, y - s * 0.9, x, y], fill=wing)
        d.ellipse([x, y - s * 0.9, x + s * flap, y], fill=wing)
        d.ellipse([x - s * 0.72 * flap, y, x, y + s * 0.62], fill=wing2)
        d.ellipse([x, y, x + s * 0.72 * flap, y + s * 0.62], fill=wing2)
        d.rectangle([x - 1.2, y - s * 0.55, x + 1.2, y + s * 0.72], fill=(70, 58, 44, 230))
        d.line([x, y - s * 0.55, x - 4, y - s * 1.05], fill=(70, 58, 44, 200), width=1)
        d.line([x, y - s * 0.55, x + 4, y - s * 1.05], fill=(70, 58, 44, 200), width=1)
    blend(img, f)


def draw_hearts(img, cx, cy, t, n=5):
    def f(d):
        for i in range(n):
            ph = (t * 0.9 + i * 0.37) % 1.0
            y = cy - ph * 170
            x = cx + math.sin(ph * 6.28 + i) * 46
            a = int(235 * (1 - ph) * min(1, ph * 6))
            s = 8 + i * 1.2
            col = (255, 120, 140, max(0, a))
            d.polygon([(x, y + s), (x - s * 1.5, y - s * 0.2), (x - s * 0.6, y - s * 1.1),
                       (x, y - s * 0.45), (x + s * 0.6, y - s * 1.1), (x + s * 1.5, y - s * 0.2)],
                      fill=col)
    blend(img, f)


def draw_food(img, x, y, t, k=1.0):
    def f(d):
        d.ellipse([x - 46*k, y - 18*k, x + 46*k, y + 18*k], fill=(235, 238, 245, 235))
        d.ellipse([x - 40*k, y - 13*k, x + 40*k, y + 12*k], fill=(208, 212, 222, 235))
        for i in range(7):
            a = i * 0.9 + 0.4
            px = x + math.cos(a) * (12 + i * 3.4) * k
            py = y - 4*k + math.sin(a) * 5*k
            d.ellipse([px - 5*k, py - 4*k, px + 5*k, py + 4*k], fill=(196, 138, 78, 240))
    blend(img, f)


# ---------------------------------------------------------------- 海报
def make_poster():
    img = background()
    draw_window(img, [1080, 96, 1830, 700])
    draw_window(img, [980, 420, 1720, 900])
    d = ImageDraw.Draw(img, "RGBA")

    # 左侧文案
    d.ellipse([142, 296, 160, 314], fill=(255, 154, 92, 240))
    d.text((174, 286), "WINDOWS 桌面宠物", font=F(25), fill=(255, 186, 146, 240))

    text_shadow(d, (136, 348), "Aria小猫咪", F(132), WHITE, off=5)

    d.text((140, 528), "一只会过日子的猫，", font=F(52, False), fill=(236, 241, 250, 240))
    d.text((140, 596), "住在你的任务栏上", font=F(52, False), fill=(236, 241, 250, 240))

    items = [
        "按真实猫的作息生活：晨跑、午睡、晚餐、扑蝶",
        "23:00 自动打烊，安静陪你睡觉",
        "点击穿透，不挡你干活",
        "可以摸、可以拎、可以喂",
    ]
    y = 726
    for s in items:
        d.ellipse([142, y + 12, 154, y + 24], fill=(255, 154, 92, 235))
        d.text((178, y), s, font=F(30, False), fill=DIM)
        y += 58

    # 底部
    blend(img, lambda dd: dd.line([140, 948, 980, 948], fill=(255, 255, 255, 40)))
    d.text((140, 962), "双击 启动.vbs 即用   ·   无需安装   ·   Windows 10 / 11",
           font=F(24, False), fill=(150, 162, 182, 220))

    # 猫
    draw_shadow(img, 1470, FLOOR - 4, 640, 105)
    paste_cat(img, "sit_1", 1470, FLOOR - 4, 840)

    # 装饰：爱心 + 蝴蝶
    draw_hearts(img, 1190, 452, 0.35, 4)
    draw_butterfly(img, 1760, 392, 0.6, 2.1)

    draw_taskbar(img, "14:05")
    os.makedirs(HERE, exist_ok=True)
    out = os.path.join(HERE, "poster.png")
    img.convert("RGB").save(out, quality=95)
    print("saved", out, img.size)
    return out


# ---------------------------------------------------------------- 视频
FPS = 30
DUR = 22.0
N = int(FPS * DUR)


def ease(k):
    k = max(0.0, min(1.0, k))
    return k * k * (3 - 2 * k)


def make_video():
    day_bg = background()
    draw_window(day_bg, [120, 96, 1180, 760])
    draw_window(day_bg, [1000, 300, 1800, 900])
    day_bg = day_bg.copy()

    night_img = background(0.55)
    draw_window(night_img, [120, 96, 1180, 760])
    draw_window(night_img, [1000, 300, 1800, 900])

    ffmpeg = None
    try:
        import imageio_ffmpeg
        ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    except Exception as e:
        print("no ffmpeg:", e)
        sys.exit(1)

    out = os.path.join(HERE, "video.mp4")
    cmd = [
        ffmpeg, "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
        "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
        "-preset", "medium", "-movflags", "+faststart", out,
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL)

    # 关键位置
    x_walk_start = 1980.0
    x_walk_end = 950.0

    for i in range(N):
        t = i / FPS

        # ---- 阶段划分
        if t < 18.6:
            base = day_bg.copy()
        else:
            base = night_img.copy()

        img = base
        d = ImageDraw.Draw(img, "RGBA")

        # 场景 1: 走入（1.0-4.4）
        if t < 4.4:
            k = ease((t - 1.0) / 3.4)
            cx = x_walk_start + (x_walk_end - x_walk_start) * k
            frame = ["walk_1", "walk_2", "walk_3", "walk_4"][int(t * 9) % 4]
            draw_shadow(img, cx, FLOOR - 2, 400, 95)
            paste_cat(img, frame, cx, FLOOR - 2, 620, flip=True)
            title_k = ease((t - 1.5) / 1.4)
            fade_text(img, 300, "Aria小猫咪", F(112), WHITE, title_k)
            fade_text(img, 440, "一只住在任务栏上的猫", F(42, False), DIM, ease((t - 2.2) / 1.2))
        # 场景 2: 坐下（4.4-7.4）
        elif t < 7.4:
            cx = x_walk_end
            breathe = 1 + 0.006 * math.sin(t * 2.2)
            draw_shadow(img, cx, FLOOR - 2, 380, 92)
            paste_cat(img, "sit_1", cx, FLOOR - 2, 620 * breathe)
            fade_text(img, 300, "按真实猫的作息生活", F(64), WHITE, ease((t - 4.6) / 0.9))
            fade_text(img, 396, "晨跑、午睡、晚餐、扑蝶", F(38, False), DIM, ease((t - 5.1) / 0.9))
        # 场景 3: 午睡（7.4-10.4）
        elif t < 10.4:
            cx = x_walk_end
            frame = "sleep_1" if math.sin(t * 1.1) > 0 else "sleep_2"
            draw_shadow(img, cx, FLOOR - 2, 380, 92)
            paste_cat(img, frame, cx, FLOOR - 2, 620)
            fade_text(img, 300, "11:00 — 14:00", F(58), ACCENT, ease((t - 7.6) / 0.8))
            fade_text(img, 386, "是雷打不动的午睡时间", F(44), WHITE, ease((t - 8.0) / 0.9))
            # 时间角标
            d.rounded_rectangle([1480, 150, 1700, 226], 18, fill=(255, 255, 255, 18))
            d.text((1508, 168), "13:20", font=F(38), fill=(236, 241, 250, 230))
            d.text((1508, 206), "午睡中", font=F(20, False), fill=(200, 210, 226, 220))
        # 场景 4: 吃饭（10.4-13.4）
        elif t < 13.4:
            cx = x_walk_end
            frame = ["eat_1", "eat_2", "eat_3"][int(t * 3.4) % 3]
            draw_shadow(img, cx, FLOOR - 2, 420, 92)
            paste_cat(img, frame, cx, FLOOR - 2, 620, flip=True)
            draw_food(img, cx + 340, FLOOR - 30, t, 1.25)
            fade_text(img, 300, "饿了会自己吃饭", F(64), WHITE, ease((t - 10.6) / 0.9))
            fade_text(img, 396, "不用你管，吃完接着睡", F(38, False), DIM, ease((t - 11.1) / 0.9))
        # 场景 5: 扑蝶（13.4-16.4）
        elif t < 16.4:
            cx = x_walk_end
            k = (t - 13.4) / 3.0
            if k < 0.35:
                frame = "pounce_1"
            elif k < 0.6:
                frame = "pounce_2"
            else:
                frame = "pounce_3"
            draw_shadow(img, cx, FLOOR - 2, 470, 88)
            paste_cat(img, frame, cx, FLOOR - 2, 620)
            bx = cx + 290 + math.sin(t * 2.6) * 44
            by = 600 + math.cos(t * 3.1) * 34
            draw_butterfly(img, bx, by, t, 1.6)
            fade_text(img, 300, "偶尔扑个蝶", F(64), WHITE, ease((t - 13.6) / 0.9))
            fade_text(img, 396, "证明自己还是只猫", F(38, False), DIM, ease((t - 14.1) / 0.9))
        # 场景 6: 摸摸（16.4-18.6）
        elif t < 18.6:
            cx = x_walk_end
            frame = "pet_1" if math.sin(t * 5) > 0 else "pet_2"
            draw_shadow(img, cx, FLOOR - 2, 330, 92)
            paste_cat(img, frame, cx, FLOOR - 2, 620)
            draw_hearts(img, cx - 60, 690, t, 5)
            fade_text(img, 300, "摸摸头", F(64), WHITE, ease((t - 16.6) / 0.8))
            fade_text(img, 396, "它会眯起眼睛，发出呼噜声", F(38, False), DIM, ease((t - 17.0) / 0.8))
        # 场景 7: 打烊（18.6-21.0）
        elif t < 21.0:
            cx = x_walk_end
            frame = "sleep_1" if math.sin(t * 1.1) > 0 else "sleep_2"
            draw_shadow(img, cx, FLOOR - 2, 430, 70)
            paste_cat(img, frame, cx, FLOOR - 2, 620, alpha=0.62)
            fade_text(img, 300, "23:00 自动打烊", F(64), WHITE, ease((t - 18.8) / 0.9))
            fade_text(img, 396, "安静下来，不吵你睡觉", F(38, False), DIM, ease((t - 19.3) / 0.9))
        # 场景 8: 收尾（21.0-22.0）
        else:
            cx = x_walk_end
            frame = "sit_1"
            draw_shadow(img, cx, FLOOR - 2, 380, 80)
            paste_cat(img, frame, cx, FLOOR - 2, 620, alpha=0.9)
            k = ease((t - 21.0) / 0.5)
            fade_text(img, 300, "Aria小猫咪", F(112), WHITE, k)
            fade_text(img, 444, "双击 启动.vbs，它就来了", F(38, False), DIM, ease((t - 21.25) / 0.5))

        # 任务栏始终在最上
        draw_taskbar(img, "23:00" if t >= 18.6 else ("13:20" if 7.4 <= t < 10.4 else "14:05"))

        proc.stdin.write(img.convert("RGB").tobytes())
        if i % 60 == 0:
            print(f"frame {i}/{N}", flush=True)

    proc.stdin.close()
    proc.wait()
    print("saved", out)
    return out


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "poster"
    if mode == "poster":
        make_poster()
    elif mode == "video":
        make_video()
    else:
        print("usage: make.py poster|video")
