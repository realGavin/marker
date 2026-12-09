"""Prepare the fixed geography layers used by the Experience batch."""

import argparse
import json
from pathlib import Path
from zipfile import ZipFile

from pyproj import CRS, Transformer
import shapefile
from shapely.geometry import Point, shape
from shapely.ops import transform
from shapely.strtree import STRtree

DATA = Path(__file__).resolve().parents[1] / "data"
MARINE_NAMES = {"Pacific", "Atlantic", "Gulf", "Caribe", "Caribbean", "Atlántico", "Arctic"}
DESERT_CODES = {"13", "14", "24", "81"}  # Central Basin and Range, Mojave, Chihuahuan, Sonoran.


def to_wgs84(archive, prj):
    with ZipFile(archive) as file:
        crs = CRS.from_wkt(file.read(prj).decode())
    return Transformer.from_crs(crs, "EPSG:4326", always_xy=True).transform


def area_keys(courses, regions):
    tree = STRtree(regions)
    return sorted(
        course["slug"] for course in courses
        if tree.query(Point(course["lng"], course["lat"]), predicate="intersects").size
    )


def mountain_regions(archive):
    path = "GMBA_Inventory_v2.0_standard_basic"
    # The ZIP also has macOS metadata with a .shp filename.
    with shapefile.Reader(f"{archive}/{path}.shp") as reader:
        for item in reader.iterShapes():
            west, south, east, north = item.bbox
            if west < -60 and east > -180 and north > 15 and south < 74:
                yield shape(item.__geo_interface__)


def desert_regions(archive):
    project = to_wgs84(archive, "us_eco_l3.prj")
    with shapefile.Reader(str(archive)) as reader:
        for item in reader.iterShapeRecords(fields=["US_L3CODE"]):
            if item.record["US_L3CODE"] in DESERT_CODES:
                yield transform(project, shape(item.shape.__geo_interface__))


def marine_coastline(archive):
    with shapefile.Reader(str(archive)) as reader:
        for item in reader.iterShapeRecords(fields=["NAME"]):
            if item.record["NAME"] not in MARINE_NAMES:
                continue
            geom = shape(item.shape.__geo_interface__).simplify(0.00007)
            lines = [geom] if geom.geom_type == "LineString" else geom.geoms
            for line in lines:
                yield [[round(lng, 6), round(lat, 6)] for lng, lat in line.coords]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path, help="Directory with gmba.zip, epa.zip and census-coastline.zip")
    args = parser.parse_args()
    courses = json.loads((DATA / "places.json").read_text())
    mountains = area_keys(courses, list(mountain_regions(args.sources / "gmba.zip")))
    desert = area_keys(courses, list(desert_regions(args.sources / "epa.zip")))
    shore = list(marine_coastline(args.sources / "census-coastline.zip"))
    if not (mountains and desert and shore):
        raise ValueError("One or more geography sources produced no features")
    output = DATA / "geo" / "experience"
    output.mkdir(parents=True, exist_ok=True)
    (output / "mountain-ranges.json").write_text(json.dumps(mountains, separators=(",", ":")))
    (output / "desert-regions.json").write_text(json.dumps(desert, separators=(",", ":")))
    (output / "marine-coastline.json").write_text(json.dumps(shore, separators=(",", ":")))
    print(f"Geography prepared: {len(mountains)} courses within mountain ranges, "
          f"{len(desert)} in desert ecoregions, {len(shore)} marine shoreline lines")


if __name__ == "__main__":
    main()
