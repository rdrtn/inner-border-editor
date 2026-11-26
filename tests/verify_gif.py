"""End-to-end GIF89a regression tests verifying animation, timing, transparency,
quantization, and exact inner-border rendering against Pillow.
"""

import os
import subprocess
import tempfile
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RUNNER = ROOT / "tests" / "run_codec.mjs"


def run_codec(in_path: Path, out_path: Path, border_px: int, hex_color: str) -> None:
    subprocess.run(
        ["node", str(RUNNER), str(in_path), str(out_path), str(border_px), hex_color],
        check=True,
    )


def test_transparent_varying_delays(tmp: Path) -> None:
    durations = [60, 120, 80, 150, 100, 200]
    frames = []
    for i in range(len(durations)):
        img = Image.new("RGBA", (120, 90), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        x = 20 + i * 12
        draw.ellipse([x, 25, x + 30, 55], fill=(40 + i * 35, 180, 240 - i * 30, 255))
        frames.append(img)

    in_gif = tmp / "trans.gif"
    out_gif = tmp / "trans_out.gif"
    frames[0].save(
        in_gif,
        save_all=True,
        append_images=frames[1:],
        duration=durations,
        loop=0,
        disposal=2,
    )

    run_codec(in_gif, out_gif, 8, "#000000")

    with Image.open(out_gif) as im:
        assert im.is_animated, "Output GIF lost animation"
        assert im.n_frames == len(durations)
        assert im.size == (120, 90)
        assert im.info.get("loop") == 0

        hashes = set()
        for i in range(im.n_frames):
            im.seek(i)
            assert im.info.get("duration") == durations[i]
            rgba = im.convert("RGBA")
            for pt in [(0, 0), (119, 0), (0, 89), (119, 89), (60, 7), (60, 82), (7, 45), (112, 45)]:
                assert rgba.getpixel(pt) == (0, 0, 0, 255), f"Frame {i} border {pt} mismatch"
            assert rgba.getpixel((12, 12))[3] == 0, f"Frame {i} transparency lost"
            hashes.add(rgba.tobytes())
        assert len(hashes) == len(durations), "Frames were duplicated/frozen"

    print("PASS: transparent + disposal=2 + varying delays")


def test_high_color_custom_hex(tmp: Path) -> None:
    frames = []
    for i in range(4):
        img = Image.new("RGB", (180, 140))
        px = img.load()
        for y in range(140):
            for x in range(180):
                px[x, y] = (
                    (x * 2 + i * 40) % 256,
                    (y * 2 + i * 30) % 256,
                    ((x + y) + i * 50) % 256,
                )
        frames.append(img)

    in_gif = tmp / "grad.gif"
    out_gif = tmp / "grad_out.gif"
    frames[0].save(in_gif, save_all=True, append_images=frames[1:], duration=90, loop=3)

    run_codec(in_gif, out_gif, 12, "#FF3366")

    with Image.open(out_gif) as im:
        assert im.is_animated and im.n_frames == 4
        assert im.info.get("loop") == 3
        hashes = set()
        for i in range(im.n_frames):
            im.seek(i)
            assert im.info.get("duration") == 90
            rgb = im.convert("RGB")
            for pt in [(0, 0), (179, 0), (0, 139), (179, 139), (90, 11), (90, 128), (11, 70), (168, 70)]:
                assert rgb.getpixel(pt) == (255, 51, 102)
            assert rgb.getpixel((12, 12)) != (255, 51, 102)
            hashes.add(rgb.tobytes())
        assert len(hashes) == 4

    print("PASS: high-color median-cut + custom hex #FF3366 + loop=3")


def test_delta_interlaced_gray(tmp: Path) -> None:
    frames = []
    for i in range(5):
        img = Image.new("RGB", (160, 120), (245, 242, 235))
        draw = ImageDraw.Draw(img)
        draw.rectangle([20, 20, 140, 100], outline=(80, 90, 100), width=2)
        x = 30 + i * 20
        draw.rectangle([x, 45, x + 22, 75], fill=(30, 120, 200))
        frames.append(img)

    in_gif = tmp / "delta.gif"
    out_gif = tmp / "delta_out.gif"
    frames[0].save(
        in_gif,
        save_all=True,
        append_images=frames[1:],
        duration=100,
        loop=0,
        optimize=True,
        interlace=True,
    )

    run_codec(in_gif, out_gif, 10, "#808080")

    with Image.open(out_gif) as im:
        assert im.is_animated and im.n_frames == 5
        hashes = set()
        for i in range(5):
            im.seek(i)
            rgb = im.convert("RGB")
            for pt in [(0, 0), (159, 119), (80, 9), (9, 60)]:
                assert rgb.getpixel(pt) == (128, 128, 128)
            cx = 30 + i * 20 + 11
            assert rgb.getpixel((cx, 60)) == (30, 120, 200)
            if i > 0:
                prev_x = 30 + (i - 1) * 20 + 5
                assert rgb.getpixel((prev_x, 60)) == (245, 242, 235)
            hashes.add(rgb.tobytes())
        assert len(hashes) == 5

    print("PASS: delta-optimized sub-rects + interlaced + gray #808080")


def main() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        test_transparent_varying_delays(tmp)
        test_high_color_custom_hex(tmp)
        test_delta_interlaced_gray(tmp)
    print("ALL GIF CODEC TESTS PASSED.")


if __name__ == "__main__":
    main()
