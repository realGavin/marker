import { extractAll } from "./extract.js";
import { transform } from "./transform.js";
import { report } from "./report.js";
import { load } from "./load.js";
import { pins } from "./pins.js";
import { seedLists } from "./seed-lists.js";
import { resolve } from "node:path";
import { parseArgs } from "./v2/args.js";

const cmd = process.argv[2];
switch (cmd) {
  case "extract":
    await extractAll(process.argv.includes("--force"));
    break;
  case "pins": {
    const out = process.argv.find((a) => a.startsWith("--out="))?.split("=")[1];
    await pins(out ? resolve(out) : undefined);
    break;
  }
  case "experience": {
    const out = process.argv.find((arg) => arg.startsWith("--out="))?.slice(6);
    const state = process.argv.find((arg) => arg.startsWith("--state="))?.slice(8).toUpperCase();
    await (await import("./experience/index.js")).buildExperience({
      out: out ? resolve(out) : undefined,
      state,
      refresh: process.argv.includes("--force"),
    });
    break;
  }
  // ---- V2 (contract docs/v2/architecture.md §6); all take --slug/--course/--all/--dry-run
  case "course":
    await (await import("./v2/course.js")).selectCourses(parseArgs(process.argv.slice(3)));
    break;
  case "holes-v2":
    await (await import("./v2/holes-v2.js")).holesV2(parseArgs(process.argv.slice(3)));
    break;
  case "scene":
    await (await import("./v2/scene.js")).scene(parseArgs(process.argv.slice(3)));
    break;
  case "dna":
    await (await import("./v2/dna.js")).dna(parseArgs(process.argv.slice(3)));
    break;
  case "greenness":
    await (await import("./v2/greenness.js")).greenness(parseArgs(process.argv.slice(3)));
    break;
  case "booking-detect":
    await (await import("./v2/booking-detect.js")).bookingDetect(parseArgs(process.argv.slice(3)));
    break;
  case "summarize":
    await (await import("./v2/summarize.js")).summarize(parseArgs(process.argv.slice(3)));
    break;
  case "load-v2":
    await (await import("./v2/load-v2.js")).loadV2(parseArgs(process.argv.slice(3)));
    break;
  case "seed-lists":
    await seedLists();
    break;
  case "embed":
    await (await import("./embed.js")).embed();
    break;
  case "describe":
    await (await import("./describe.js")).describe();
    break;
  case "icon":
    await (await import("./icon.js")).icon();
    break;
  case "scrub":
    await (await import("./scrub.js")).scrub();
    break;
  case "extract-holes":
    await (await import("./holes.js")).extractHoles(process.argv.includes("--force"));
    break;
  case "enrich-holes":
    await (await import("./holes.js")).enrichHoles();
    break;
  case "enrich-par":
    await (await import("./enrich-par.js")).enrichPar();
    break;
  case "extract-holes-geom":
    await (await import("./holes-geom.js")).extractHolesGeom(
      process.argv.includes("--force"),
      process.argv.find((a) => a.startsWith("--state="))?.split("=")[1],
    );
    break;
  case "enrich-length":
    await (await import("./enrich-length.js")).enrichLength();
    break;
  case "enrich-elevation": {
    if (process.argv.includes("--redo-sparse")) {
      await (await import("./enrich-elevation.js")).markSparseElevation();
      break;
    }
    const limitArg = process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1];
    await (await import("./enrich-elevation.js")).enrichElevation(limitArg ? Number(limitArg) : undefined);
    break;
  }
  case "enrich-setting": {
    const limitArg = process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1];
    await (await import("./enrich-setting.js")).enrichSetting(limitArg ? Number(limitArg) : undefined);
    break;
  }
  case "enrich-wind": {
    const limitArg = process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1];
    await (await import("./enrich-wind.js")).enrichWind(limitArg ? Number(limitArg) : undefined);
    break;
  }
  case "enrich-season":
    await (await import("./enrich-season.js")).enrichSeason();
    break;
  case "enrich-wikidata":
    await (await import("./enrich-wikidata.js")).enrichWikidata();
    break;
  case "enrich-city":
    await (await import("./enrich-city.js")).enrichCity();
    break;
  case "report-intel":
    await (await import("./report-intel.js")).reportIntel();
    break;
  case "photos":
    await (await import("./photos.js")).photos();
    break;
  case "photos-report":
    await (await import("./photos.js")).photosReport();
    break;
  case "photos-upload":
    await (await import("./photos-upload.js")).photosUpload();
    break;
  case "transform":
    await transform();
    break;
  case "report":
    await report();
    break;
  case "load":
    await load();
    break;
  case "all":
    await extractAll();
    await transform();
    await report();
    break;
  default:
    console.log(
      "usage: pnpm etl <extract|transform|report|load|all|" +
        "extract-holes|enrich-holes|enrich-par|extract-holes-geom|enrich-length|" +
        "enrich-elevation|enrich-setting|enrich-wind|enrich-season|enrich-wikidata|enrich-city|" +
        "report-intel|pins|experience|seed-lists|embed|describe|icon|scrub|photos|photos-report|photos-upload|" +
        "course|holes-v2|scene|dna|greenness|booking-detect|summarize|load-v2> " +
        "[--force] [--state=XX] [--limit=N] [--redo-sparse] [--out=FILE] [--provider local|anthropic]\n" +
        "V2 commands: --slug <slug> (repeatable) | --course <way/123|relation/123> | --all, plus --dry-run",
    );
    process.exit(1);
}
