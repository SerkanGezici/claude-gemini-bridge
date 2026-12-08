"""ADR-0007: photo edits on a region found by a local segmentation model (MediaPipe selfie multiclass).

Usage: image_tools.py recolor <model.tflite> <image> <region> <color> [output] [strength]
  region   hair | skin | face | clothes | background
  color    #RRGGBB or a name (blonde/sarı, red/kızıl, black/siyah, …)
  output   default: <name>_duzenlendi<ext> next to the image (never overwrites)
  strength 0..1 (default 1)

Recolors in LAB: the region moves to the target colour, strand/fabric texture and light are kept.
Prints one result line (SONUÇ …) and a short report; exit code 0 on success.
"""
import os
import re
import sys

REGIONS = {"hair": [1], "skin": [2, 3], "face": [3], "clothes": [4], "background": [0]}
REGION_TR = {"hair": "saç", "skin": "ten", "face": "yüz", "clothes": "kıyafet", "background": "arka plan"}
COLORS = {
    "blonde": "#C9A56B", "sarı": "#C9A56B", "sari": "#C9A56B", "platinum": "#E3D5B8", "platin": "#E3D5B8",
    "red": "#A5452A", "kızıl": "#A5452A", "kizil": "#A5452A", "auburn": "#7A3A22",
    "brown": "#6B4A2E", "kahverengi": "#6B4A2E", "black": "#242020", "siyah": "#242020",
    "gray": "#9A9A9A", "grey": "#9A9A9A", "gri": "#9A9A9A", "white": "#F2F2F2", "beyaz": "#F2F2F2",
    "blue": "#3A6FD8", "mavi": "#3A6FD8", "green": "#3E9A4F", "yeşil": "#3E9A4F", "yesil": "#3E9A4F",
    "kırmızı": "#C4302B", "kirmizi": "#C4302B", "pink": "#E58FB0", "pembe": "#E58FB0",
    "purple": "#7B4FB8", "mor": "#7B4FB8", "orange": "#E08A3A", "turuncu": "#E08A3A",
}


def host_path(p: str) -> str:
    """C:\\Users\\x → /mnt/c/Users/x, \\\\wsl.localhost\\<distro>\\home\\x → /home/x (under WSL); other paths unchanged."""
    if os.name == "nt":
        return p
    m = re.match(r"^([A-Za-z]):[\\/](.*)$", p)
    if m:
        return f"/mnt/{m.group(1).lower()}/{m.group(2).replace(chr(92), '/')}"
    u = re.match(r"^\\\\wsl(?:\.localhost|\$)\\[^\\]+(\\.*)?$", p, re.I)
    if u:
        return (u.group(1) or "/").replace(chr(92), "/")
    return p


def parse_color(c: str):
    c = COLORS.get(c.strip().lower(), c.strip())
    if not re.fullmatch(r"#?[0-9A-Fa-f]{6}", c):
        return None
    c = c.lstrip("#")
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


def _same(a: str, b: str) -> bool:
    return os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b))


def out_path(src: str, given: str | None) -> str:
    """Output path that is never the original and never an existing file."""
    ext = os.path.splitext(src)[1]
    if given:
        given = host_path(given)
        # A bare name goes next to the photo, not into the session's working directory.
        cand = given if os.path.isabs(given) else os.path.join(os.path.dirname(os.path.abspath(src)), given)
        if not os.path.splitext(cand)[1]:
            cand += ext
        stem, ext = os.path.splitext(cand)
    else:
        stem = os.path.splitext(src)[0] + "_duzenlendi"
        cand = stem + ext
    n = 2
    while _same(cand, src) or os.path.exists(cand):
        cand, n = f"{stem}_{n}{ext}", n + 1
    return cand


def recolor(model: str, src: str, region: str, color: str, output: str | None = None, strength: float = 1.0) -> int:
    src = host_path(src)
    if region not in REGIONS:
        print(f"SONUÇ: HATA — bilinmeyen bölge '{region}' (geçerli: {', '.join(REGIONS)})")
        return 2
    rgb_t = parse_color(color)
    if rgb_t is None:
        print(f"SONUÇ: HATA — renk anlaşılmadı '{color}' (#RRGGBB ya da: {', '.join(sorted({k for k in COLORS if k.isascii()}))})")
        return 2
    if not os.path.isfile(src):
        print(f"SONUÇ: HATA — dosya yok: {src}")
        return 2
    import numpy as np
    import cv2
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
    from PIL import Image, ImageOps

    img = ImageOps.exif_transpose(Image.open(src))
    alpha = img.getchannel("A") if img.mode in ("RGBA", "LA") else None
    rgb = np.ascontiguousarray(np.array(img.convert("RGB")))
    h, w = rgb.shape[:2]
    seg = vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(
        base_options=BaseOptions(model_asset_path=model), output_confidence_masks=True, output_category_mask=False))
    masks = seg.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)).confidence_masks
    m = np.sum([masks[i].numpy_view().astype(np.float32) for i in REGIONS[region]], axis=0)
    m = cv2.resize(m, (w, h), interpolation=cv2.INTER_LINEAR)
    m = np.clip((m - 0.35) / 0.4, 0.0, 1.0)  # confident core, soft edge
    m = cv2.GaussianBlur(m, (0, 0), max(1.0, min(h, w) / 400))
    core = m > 0.5
    share = 100.0 * core.mean()
    if core.sum() < 50:
        print(f"SONUÇ: HATA — görselde {REGION_TR[region]} bulunamadı (maske boş). Model yalnız insan fotoğraflarında saç/ten/yüz/kıyafet/arka planı ayırır.")
        return 3

    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    tl = cv2.cvtColor(np.array(rgb_t, np.uint8).reshape(1, 1, 3), cv2.COLOR_RGB2LAB).astype(np.float32)[0, 0]
    L = lab[..., 0]
    mean_l, std_l = L[core].mean(), L[core].std() + 1e-3
    rel = (L - mean_l) / std_l  # texture, highlights and shadows of the region
    new = lab.copy()
    new[..., 0] = np.clip(tl[0] + rel * max(14.0, std_l * 1.2), 0, 255)
    shade = np.clip(1.0 - rel * 0.18, 0.7, 1.3)  # shadows a little richer, highlights paler
    for ch in (1, 2):
        new[..., ch] = 128 + (tl[ch] - 128) * shade + (lab[..., ch] - lab[..., ch][core].mean()) * 0.25
    k = (m * max(0.0, min(1.0, strength)))[..., None]
    out = cv2.cvtColor(np.clip(lab * (1 - k) + new * k, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)

    dst = out_path(src, output)
    res = Image.fromarray(out)
    if alpha is not None:
        res.putalpha(alpha)
    ext = os.path.splitext(dst)[1].lower()
    try:
        if ext in (".jpg", ".jpeg"):
            res.convert("RGB").save(dst, quality=95, exif=img.info.get("exif", b""))
        else:
            res.save(dst)
    except (OSError, ValueError) as e:
        print(f"SONUÇ: HATA — kaydedilemedi: {dst} ({e})")
        return 5
    outside = float(np.abs(out.astype(np.int16) - rgb.astype(np.int16))[m < 0.02].mean()) if (m < 0.02).any() else 0.0
    print(f"SONUÇ: TAMAM — {REGION_TR[region]} #{''.join(f'{v:02X}' for v in rgb_t)} rengine boyandı → {dst}")
    print(f"Maske: görüntünün %{share:.1f}'i · bölge dışı ortalama değişim {outside:.2f} (0 = dokunulmadı) · {w}x{h}")
    print("Sonucu Read ile aç ve kontrol et: maske taşmış ya da eksik kalmışsa söyle; yanlışsa kullanıcıya 'oldu' deme.")
    return 0


def main(argv) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if len(argv) < 6 or argv[1] != "recolor":
        print(__doc__)
        return 2
    output = argv[6] if len(argv) > 6 and argv[6] else None
    try:
        strength = float(argv[7]) if len(argv) > 7 else 1.0
    except ValueError:
        strength = 1.0
    try:
        return recolor(argv[2], argv[3], argv[4], argv[5], output, strength)
    except ModuleNotFoundError as e:
        print(f"SONUÇ: HATA — görsel araçları kurulu değil ({e.name}). Kurulum: claude-gemini --setup-docs")
        return 4


if __name__ == "__main__":
    sys.exit(main(sys.argv))
