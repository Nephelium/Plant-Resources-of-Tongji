"""Generate the searchable species index and small photographs from survey originals."""
import json
from pathlib import Path

from PIL import Image


root = Path(__file__).resolve().parents[1]
public = root / "public"
legacy = public / "legacy"
source = (legacy / "data/ligneous_plants.geojson.js").read_text(encoding="utf-8-sig")
features = json.loads(source.split("=", 1)[1].strip().rstrip(";"))["features"]
features.extend(json.loads((public / "maps/campus-supplement.geojson").read_text(encoding="utf-8"))["features"])
species = {}
for feature in features:
    plant = feature["properties"]
    name = plant["chinese_name"]
    if name.strip():
        species.setdefault(name, {k: plant[k] for k in (
            "chinese_name", "scientific_name", "category", "family", "color",
            "code_id", "flower_period", "fruit_period",
        )})

catalog = public / "catalog"
catalog.mkdir(exist_ok=True)
images = json.loads((root / "src/data/plant-images.json").read_text(encoding="utf-8"))
sheets = json.loads((root / "src/data/plant-photo-regions.json").read_text(encoding="utf-8"))
count = 0
for name in sorted(species):
    if name not in images:
        continue
    folder = catalog / "photos" / name
    folder.mkdir(parents=True, exist_ok=True)
    with Image.open(legacy / "images/plants" / images[name]) as sheet:
        regions = sheets[name]["regions"]
        for index, (x, y, width, height) in enumerate(regions):
            panel = sheet.crop((x, y, x + width, y + height)).convert("RGB")
            for size in (320, 640):
                image = panel.copy()
                image.thumbnail((size, size * 2), Image.Resampling.LANCZOS)
                image.save(folder / f"{index}-{size}.webp", quality=81, method=4)
                count += 1
(catalog / "species.json").write_text(
    json.dumps(list(species.values()), ensure_ascii=False, separators=(",", ":")) + "\n",
    encoding="utf-8",
)
print(f"{len(species)} species, {count} preview images")
