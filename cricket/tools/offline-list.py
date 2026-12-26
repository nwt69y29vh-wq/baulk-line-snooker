"""Writes the list of files into sw.js. Run it after adding or removing one."""
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
files = ["./", "index.html", "css/style.css", "manifest.webmanifest", "fonts/archivo.woff2", "vendor/three.min.js"]
files += sorted(p.relative_to(root).as_posix() for p in (root / "js").rglob("*.js"))
files += sorted(p.relative_to(root).as_posix() for d in ("img", "icons") for p in (root / d).rglob("*") if p.suffix in (".webp", ".svg", ".png"))
sw = root / "sw.js"
s = sw.read_text()
s = re.sub(r"const FILES = \[\n.*?\];", "const FILES = [\n" + "".join(f'  "{f}",\n' for f in files) + "];", s, flags=re.S)
sw.write_text(s)
print(len(files), "files")
