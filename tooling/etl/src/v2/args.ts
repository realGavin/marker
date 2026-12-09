/**
 * CLI flags shared by every V2 command:
 *   --slug <slug>        (repeatable; also --slug=a,b)
 *   --course <osm ref>   (repeatable; way/123, relation/123, w123, r123, or a bare id = way)
 *   --all                run on every course that has the command's inputs
 *   --dry-run            print what would be written/called; no network writes, no paid calls
 *   --force              ignore caches (OSM features, holes)
 *   --refetch            with --course: re-fetch the course boundary/admin data and refresh its places.json row
 */
export interface V2Args {
  slugs: string[];
  courses: string[];
  all: boolean;
  dryRun: boolean;
  force: boolean;
  /** raw access for command-specific flags (--limit=N, --max=N …) */
  get(name: string): string | undefined;
}

/** Flags that take a value, accepted as `--flag value` as well as `--flag=value`. */
const VALUE_FLAGS = new Set(["slug", "course", "provider", "weeks", "max-courses", "limit", "out"]);

export function parseArgs(argv: string[]): V2Args {
  const slugs: string[] = [];
  const courses: string[] = [];
  const kv = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const m = a.match(/^--([a-z0-9-]+)(?:=(.*))?$/);
    if (!m) continue;
    const name = m[1]!;
    let value = m[2];
    if (value === undefined && VALUE_FLAGS.has(name) && argv[i + 1] && !argv[i + 1]!.startsWith("--")) {
      value = argv[++i]!;
    }
    if (name === "slug" && value) slugs.push(...value.split(",").filter(Boolean));
    else if (name === "course" && value) courses.push(...value.split(",").filter(Boolean));
    else kv.set(name, value ?? "true");
  }
  return {
    slugs,
    courses,
    all: kv.has("all"),
    dryRun: kv.has("dry-run"),
    force: kv.has("force"),
    get: (n) => kv.get(n),
  };
}

/** Normalise an OSM reference to "way/123" / "relation/123". */
export function normaliseOsmRef(ref: string): string {
  const s = ref.trim().toLowerCase();
  let m = s.match(/^(way|relation)[/:]?(\d+)$/);
  if (m) return `${m[1]}/${m[2]}`;
  m = s.match(/^([wr])(\d+)$/);
  if (m) return `${m[1] === "w" ? "way" : "relation"}/${m[2]}`;
  m = s.match(/^(\d+)$/);
  if (m) return `way/${m[1]}`;
  m = s.match(/openstreetmap\.org\/(way|relation)\/(\d+)/);
  if (m) return `${m[1]}/${m[2]}`;
  throw new Error(`--course: can't parse OSM reference "${ref}" (use way/123 or relation/123)`);
}
