"""Seed a private simulator cache from the most recent local gallery."""
import json
from pathlib import Path
from shutil import copyfile
import sys

source, target = (Path(arg).resolve() for arg in sys.argv[1:])
manifest = json.loads((source / 'gallery.json').read_text())
items = []
target.mkdir(parents=True, exist_ok=True)
for item in manifest['items']:
    path = (source / item['thumbnail']).resolve()
    if not path.is_relative_to(source) or path.suffix.lower() != '.jpg' or not path.is_file():
        continue
    name = f"preview-{int(item['handle'])}.jpg"
    copyfile(path, target / name)
    items.append({**item, 'thumbnail': name})
(target / 'gallery.json').write_text(json.dumps({**manifest, 'items': items}))
print(f"Loaded {len(items)} camera previews into Simulator.")
