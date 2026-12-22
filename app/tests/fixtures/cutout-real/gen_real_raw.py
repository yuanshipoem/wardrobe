#!/usr/bin/env python3
"""把一张真实照片缩成 480/1200/2000 三档长边，写入 raw/。

用法：
    python gen_real_raw.py <id> <源图片路径>

例：
    python gen_real_raw.py camel-coat /path/to/camel.jpg
"""
import os
import sys
from PIL import Image

LEVELS = (480, 1200, 2000)
RAW_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "raw")


def main():
    if len(sys.argv) < 3:
        print("usage: gen_real_raw.py <id> <source-image>", file=sys.stderr)
        sys.exit(2)
    sample_id, src_path = sys.argv[1], sys.argv[2]
    os.makedirs(RAW_DIR, exist_ok=True)
    im = Image.open(src_path).convert("RGB")
    w, h = im.size
    for side in LEVELS:
        r = side / max(w, h)
        nw, nh = max(16, round(w * r)), max(16, round(h * r))
        out = im.resize((nw, nh), Image.LANCZOS)
        dest = os.path.join(RAW_DIR, f"{sample_id}_{side}.jpg")
        out.save(dest, quality=92)
        print(f"{dest}  {out.size}")


if __name__ == "__main__":
    main()
