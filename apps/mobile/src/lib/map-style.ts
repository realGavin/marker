import { layers, namedFlavor } from "@protomaps/basemaps";
import { env } from "./env";

/**
 * Basemap style assembled locally from the Protomaps layer definitions —
 * tiles come from OUR host (dev: local pmtiles server; prod: Cloudflare R2 +
 * worker), never a metered map API. Fonts/sprites are static Protomaps assets.
 */
const ASSETS = "https://protomaps.github.io/basemaps-assets";

export function buildMapStyle(): string {
  return JSON.stringify(vectorStyle("light"));
}

function vectorStyle(flavor: "light" | "dark") {
  return {
    version: 8,
    glyphs: `${ASSETS}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${ASSETS}/sprites/v4/${flavor}`,
    sources: {
      protomaps: {
        type: "vector",
        tiles: [env.tileUrl],
        maxzoom: 14,
        attribution: "© OpenStreetMap contributors, Protomaps",
      },
    },
    layers: layers("protomaps", namedFlavor(flavor), { lang: "en" }),
  };
}

export function buildExploreMapStyle(showAerial: boolean): string {
  const base = vectorStyle("dark");
  if (!showAerial || !env.exploreAerialTileUrl) return JSON.stringify(base);

  // Draw labels above the imagery, with the vector basemap underneath for areas
  // that have no aerial tiles. Both layers use their real geographic coordinates.
  const content = base.layers.filter((layer) => layer.type !== "symbol");
  const labels = base.layers.flatMap((layer) => {
    if (layer.type !== "symbol" || !/^(places_|water_label_)/.test(layer.id)) return [];
    return [{
      ...layer,
      paint: {
        ...layer.paint,
        "text-color": "#E6EBE8",
        "text-halo-color": "#192421",
        "text-halo-width": 1,
      },
    }];
  });
  return JSON.stringify({
    ...base,
    sources: {
      ...base.sources,
      aerial: {
        type: "raster",
        tiles: [env.exploreAerialTileUrl],
        tileSize: 256,
        maxzoom: 16,
        attribution: "USGS The National Map, USDA NAIP",
      },
    },
    layers: [
      ...content,
      { id: "explore-aerial", type: "raster", source: "aerial", paint: {
        "raster-brightness-max": 0.89,
        "raster-saturation": -0.15,
      } },
      ...labels,
    ],
  });
}
