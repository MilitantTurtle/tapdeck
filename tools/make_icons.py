"""Draws the TapDeck home-screen icon (silver gradient, 3x2 keys, one lit) as PNGs. No image libs."""
import os
import struct
import sys
import zlib

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web")


def png(w, h, px):
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + bytes(px[y * w * 4:(y + 1) * w * 4]) for y in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def lerp(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def rr_inside(x, y, x0, y0, x1, y1, r):
    """Signed-ish coverage for a rounded rect (1 inside, 0 outside, soft 1px edge)."""
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5 - r
    return max(0.0, min(1.0, 0.5 - d))


def draw(S):
    px = bytearray(S * S * 4)
    top, mid, bot = (244, 246, 248), (196, 202, 209), (124, 132, 142)
    keys = []
    m, g = S * 0.16, S * 0.06
    kw = (S - 2 * m - 2 * g) / 3
    kh = (S - 2 * m - g) / 2.15
    oy = (S - (2 * kh + g)) / 2
    for r in range(2):
        for c in range(3):
            x0 = m + c * (kw + g)
            y0 = oy + r * (kh + g)
            keys.append((x0, y0, x0 + kw, y0 + kh, (r, c) == (0, 2)))
    rad = S * 0.07
    lit = (34, 166, 201)
    for y in range(S):
        for x in range(S):
            t = (x * 0.35 + y) / (S * 1.35)
            col = lerp(top, mid, t * 2) if t < 0.5 else lerp(mid, bot, (t - 0.5) * 2)
            # sheen
            s = max(0.0, 1 - abs((x - y * 0.6) / S - 0.1) * 3) * 0.10
            col = lerp(col, (255, 255, 255), s)
            for (x0, y0, x1, y1, on) in keys:
                # shadow
                sh = rr_inside(x, y - S * 0.012, x0, y0, x1, y1, rad) * 0.22
                if sh:
                    col = lerp(col, (40, 50, 60), sh)
                cov = rr_inside(x + 0.5, y + 0.5, x0, y0, x1, y1, rad)
                if cov:
                    ky = (y - y0) / (y1 - y0)
                    kc = lerp((112, 214, 236), (20, 120, 160), ky) if on else lerp((252, 253, 254), (190, 197, 205), ky)
                    if ky < 0.45:
                        kc = lerp(kc, (255, 255, 255), (0.45 - ky) * 0.6)
                    col = lerp(col, kc, cov)
            i = (y * S + x) * 4
            px[i:i + 4] = bytes((int(col[0]), int(col[1]), int(col[2]), 255))
    return px


if __name__ == "__main__":
    for S in (180, 192, 512):
        with open(os.path.join(OUT, "icon-%d.png" % S), "wb") as f:
            f.write(png(S, S, draw(S)))
        print("wrote icon-%d.png" % S)
    # Windows .ico for the startup shortcut: one 256 px PNG entry
    p = png(256, 256, draw(256))
    ico = struct.pack("<HHH", 0, 1, 1) + struct.pack("<BBBBHHII", 0, 0, 0, 0, 1, 32, len(p), 22) + p
    with open(os.path.join(OUT, "icon.ico"), "wb") as f:
        f.write(ico)
    print("wrote icon.ico")
