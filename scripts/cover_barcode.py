"""Read only EAN-13 serial symbols on the supplied rendered cover."""
import io
import json
import sys

from PIL import Image
import zxingcpp

with Image.open(io.BytesIO(sys.stdin.buffer.read(6 * 1024 * 1024))) as image:
    if image.width * image.height > 12000000:
        raise ValueError("Cover exceeds pixel limit")
    codes = zxingcpp.read_barcodes(image, formats=zxingcpp.BarcodeFormat.EAN13)
    print(json.dumps([c.text for c in codes if c.valid and c.text.startswith("977")]))
