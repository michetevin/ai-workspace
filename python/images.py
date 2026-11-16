"""Batch image transformations for the isolated Workspace runtime."""

import json
import sys
import warnings
from pathlib import Path

from PIL import Image, ImageEnhance, ImageOps

Image.MAX_IMAGE_PIXELS = 32_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
ALLOWED_TYPES = {"JPEG", "PNG", "WEBP", "BMP", "TIFF"}


def process(source, destination, options):
    if not source.is_file() or source.stat().st_size > 80 * 1024 * 1024:
        raise ValueError("Choose an image under 80 MB.")
    with Image.open(source, formats=list(ALLOWED_TYPES)) as incoming:
        image = ImageOps.exif_transpose(incoming)
        size = (options["width"], options["height"])
        if options["fit"] == "crop":
            image = ImageOps.fit(image, size, Image.Resampling.LANCZOS)
        else:
            image.thumbnail(size, Image.Resampling.LANCZOS)
        image = ImageEnhance.Contrast(image).enhance(options["contrast"])
        image = ImageEnhance.Sharpness(image).enhance(options["sharpness"])
        format_name = options["format"].upper()
        if format_name == "JPEG" and "A" in image.getbands():
            rgba = image.convert("RGBA")
            flattened = Image.new("RGB", rgba.size, "white")
            flattened.paste(rgba, mask=rgba.getchannel("A"))
            image = flattened
        if format_name == "JPEG":
            image = image.convert("RGB")
        image.info.clear()
        save_options = (
            {"compress_level": round((100 - options["quality"]) * 9 / 99)}
            if format_name == "PNG"
            else {"quality": options["quality"]}
        )
        with destination.open("xb") as output:
            try:
                image.save(output, format_name, **save_options)
            except Exception:
                output.close()
                destination.unlink(missing_ok=True)
                raise


def main(job_file, result_file):
    job = json.loads(Path(job_file).read_text(encoding="utf8"))
    options = job["options"]
    width, height = options["width"], options["height"]
    if not (1 <= width <= 8192 and 1 <= height <= 8192 and width * height <= 32_000_000):
        raise ValueError("Invalid image dimensions.")
    if not 1 <= len(job["files"]) <= 120:
        raise ValueError("Invalid batch length.")
    output_dir = Path(job["output"])
    results = []
    for index, path in enumerate(job["files"], start=1):
        source = Path(path)
        suffix = {"jpeg": "jpg", "png": "png", "webp": "webp"}[options["format"]]
        destination = output_dir / f"{index:03d}-{source.stem[:90]}.{suffix}"
        try:
            process(source, destination, options)
            results.append({"name": destination.name, "success": True})
        except (OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
            results.append({"name": source.name, "success": False, "reason": "Unsupported, oversized, or unreadable image."})
    Path(result_file).write_text(json.dumps(results, ensure_ascii=False), encoding="utf8")


if __name__ == "__main__":
    main(*sys.argv[1:])
