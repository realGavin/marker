"""Extract mapped golf boundaries from the local Protomaps archive by exact OSM identity."""

import argparse
from collections import defaultdict
import gzip
import json
import math
from pathlib import Path
import re

import numpy as np
from mapbox_vector_tile.decoder import TileData
from pmtiles.reader import MmapSource, Reader
from shapely import affinity, contains_xy, make_valid, union_all
from shapely.geometry import LineString, box, shape
from shapely.ops import transform
from shapely.strtree import STRtree

DATA = Path(__file__).resolve().parents[1] / "data"
OSM_TYPE_OFFSET = {"way": 2 << 44, "relation": 3 << 44}
METRES_PER_DEGREE = 111_320
FOOTPRINT_SEARCH_M = 5_000
SHORELINE_M = 500
COASTAL_SETTING_M = 2_000


def tile_position(lng, lat, scale):
    return (
        (lng + 180) * scale / 360,
        (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) * scale / 2,
    )


def local_metrics(area, near_coast, area_samples):
    west, south, east, north = area.bounds
    latitude = (south + north) / 2
    lng_scale = METRES_PER_DEGREE * math.cos(math.radians(latitude))
    local = affinity.scale(area, xfact=lng_scale, yfact=METRES_PER_DEGREE, origin=(0, 0))
    if local.area < 10_000:
        return None
    result = {}
    shore_parts = []
    dx = COASTAL_SETTING_M / lng_scale
    dy = COASTAL_SETTING_M / METRES_PER_DEGREE
    bounds = box(west - dx, south - dy, east + dx, north + dy)
    for line in near_coast.query(bounds):
        clipped = near_coast.geometries[line].intersection(bounds)
        if not clipped.is_empty:
            shore_parts.append(affinity.scale(clipped, xfact=lng_scale, yfact=METRES_PER_DEGREE, origin=(0, 0)))
    if shore_parts:
        shoreline = union_all(shore_parts)
        coastal_area = shoreline.buffer(SHORELINE_M).intersection(local).area
        setting_area = shoreline.buffer(COASTAL_SETTING_M).intersection(local).area
        result["marineAreaM2"] = round(coastal_area)
        result["marineShare"] = round(coastal_area / local.area, 4)
        result["coastalSettingAreaM2"] = round(setting_area)
        result["coastalSettingShare"] = round(setting_area / local.area, 4)

    if area_samples:
        # Sample the mapped footprint, independent of the fairway centre lines.
        # The raster class is evaluated in the TypeScript batch.
        x0, y0, x1, y1 = local.bounds
        x, y = np.meshgrid(np.arange(x0 + 35, x1, 70), np.arange(y0 + 35, y1, 70))
        points = contains_xy(local, x, y)
        if np.count_nonzero(points) >= 20:
            result["surfacePoints"] = [[round(a / lng_scale, 6), round(b / METRES_PER_DEGREE, 6)]
                                       for a, b in zip(x[points], y[points])]
    return result


def read_footprints(archive, courses):
    pieces = defaultdict(list)
    coords = {}
    with archive.open("rb") as file:
        reader = Reader(MmapSource(file))
        zoom = min(14, reader.header()["max_zoom"])
        scale = 2 ** zoom
        if zoom < 13:
            raise ValueError("The Protomaps archive needs zoom 13 or higher.")
        tiles = set()
        for osm_id, course in courses.items():
            x, y = map(math.floor, tile_position(course["lng"], course["lat"], scale))
            coords[osm_id] = box(x - 1, y - 1, x + 2, y + 2)
            tiles.update((i, j) for i in range(x - 1, x + 2) for j in range(y - 1, y + 2))

        print(f"Reading {len(tiles)} tiles for {len(courses)} coastal and desert candidates.", flush=True)
        for index, (x, y) in enumerate(sorted(tiles), 1):
            if index % 2_000 == 0:
                print(f"Read {index}/{len(tiles)} tiles.", flush=True)
            raw = reader.get(zoom, x, y)
            if not raw:
                continue
            tile = TileData(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
            land = next((layer for layer in tile.tile.layers if layer.name == "landuse"), None)
            if land is None or "kind" not in land.keys:
                continue
            kind = list(land.keys).index("kind")
            golf = {i for i, val in enumerate(land.values) if val.string_value == "golf_course"}
            if not golf:
                continue
            for feature in land.features:
                if feature.id not in courses or feature.type != 3:
                    continue
                if not any(k == kind and v in golf for k, v in zip(feature.tags[::2], feature.tags[1::2])):
                    continue
                geometry = tile.parse_geometry(feature.geometry, feature.type, land.extent, True,
                                               lambda a, b: (x + a / land.extent, y + b / land.extent))
                area = make_valid(shape(geometry)).intersection(box(x, y, x + 1, y + 1))
                if area.area > 0:
                    pieces[feature.id].append(area)

    if not pieces:
        raise ValueError("The archive has no identifiable golf_course polygons.")

    for osm_id, fragments in pieces.items():
        area = union_all(fragments)
        if area.intersects(coords[osm_id].boundary):
            continue  # A clipped boundary cannot supply a footprint share.
        area = transform(lambda x, y: (
            np.asarray(x) / scale * 360 - 180,
            np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * np.asarray(y) / scale)))),
        ), area)
        yield courses[osm_id]["slug"], area


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=DATA / "basemap-us.pmtiles")
    args = parser.parse_args()
    geo = DATA / "geo" / "experience"
    coast = STRtree([LineString(line) for line in json.loads((geo / "marine-coastline.json").read_text())])
    desert = set(json.loads((geo / "desert-regions.json").read_text()))
    courses = {}
    for row in json.loads((DATA / "places.json").read_text()):
        ref = re.fullmatch(r"(way|relation)/(\d+)", row["source_ref"])
        if row["country"] != "US" or not ref:
            continue
        lng, lat = row["lng"], row["lat"]
        dy = FOOTPRINT_SEARCH_M / METRES_PER_DEGREE
        dx = dy / math.cos(math.radians(lat))
        near_marine = coast.query(box(lng - dx, lat - dy, lng + dx, lat + dy)).size
        if row["slug"] in desert or near_marine:
            courses[OSM_TYPE_OFFSET[ref[1]] + int(ref[2])] = row
    result = {}
    for slug, footprint in read_footprints(args.archive, courses):
        metrics = local_metrics(footprint, coast, slug in desert)
        if metrics is not None:
            result[slug] = metrics
    if not result:
        raise ValueError("The archive produced no usable golf-course footprints.")
    pending = geo / "course-footprints.json.tmp"
    pending.write_text(json.dumps(result, sort_keys=True, separators=(",", ":")) + "\n")
    pending.replace(geo / "course-footprints.json")
    print(f"Mapped footprints for {len(result)} courses.")


if __name__ == "__main__":
    main()
