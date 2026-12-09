/**
 * Worker-rendered pages: the course embed (/embed/{slug}) and the course dashboard (/manage).
 * Visual language "Machined Light": paper-white surfaces, black controls, hairlines, sharp
 * corners, gold #C9A227 as the single signal colour. Every interpolated value is escaped.
 */

/** Escape for HTML text and double-quoted attribute values. */
export function esc(v: unknown): string {
  return String(v ?? "").replace(/[&<>"'`]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : c === "'" ? "&#39;" : "&#96;",
  );
}

/** JSON safe to place inside an inline <script>. */
export function scriptJson(v: unknown): string {
  return JSON.stringify(v ?? null)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(new RegExp(String.fromCharCode(0x2028), "g"), "\\u2028")
    .replace(new RegExp(String.fromCharCode(0x2029), "g"), "\\u2029");
}

/** Only http(s) or same-origin absolute paths are allowed into src/href attributes. */
export function safeUrl(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  if (v.startsWith("/") && !v.startsWith("//")) return v;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

const BASE_CSS = `
:root{--ink:#141414;--paper:#fff;--bg:#F5F5F3;--mute:#85858A;--hair:#DADAD6;--gold:#C9A227;--goldtext:#A8871E;
  --font:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Helvetica,Arial,sans-serif}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:var(--font);color:var(--ink);background:var(--bg);-webkit-font-smoothing:antialiased}
.cap{font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:var(--mute)}
h1,h2{font-weight:500;letter-spacing:1.2px;text-transform:uppercase}
h1{font-size:14px}h2{font-size:12px}
button,.btn{appearance:none;border:1px solid var(--ink);background:var(--paper);color:var(--ink);border-radius:0;
  font:500 11px/1 var(--font);letter-spacing:1.3px;text-transform:uppercase;padding:10px 14px;cursor:pointer;text-decoration:none;
  display:inline-block}
button.primary,.btn.primary{background:var(--ink);color:var(--paper)}
button:disabled{opacity:.4;cursor:default}
input,select,textarea{font:14px var(--font);color:var(--ink);background:var(--paper);border:1px solid var(--hair);border-radius:0;
  padding:9px 10px;width:100%}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--ink)}
a{color:var(--ink)}
`;

// ------------------------------------------------------------------------------------ embed

export interface TourManifest {
  version: 1;
  slug: string;
  video: { url: string; poster?: string | null } | null;
  photoreal: { tilesetUrl: string } | null;
  publishedAt?: string;
}

export interface EmbedScene {
  name: string;
  holes: { number: number; par: number | null }[];
}

/*
 * Copy-paste embed snippet for a course website (replace the origin + slug):
 *
 *   <iframe src="https://marker-tiles.example.workers.dev/embed/pebble-beach-golf-links-ca"
 *           width="100%" height="760" style="border:0;max-width:1100px" loading="lazy"
 *           allow="fullscreen; autoplay" title="Course tour · Marker Golf"></iframe>
 *
 * Optional ?hole=7 opens a specific hole.
 */
export function embedPage(opts: {
  origin: string;
  slug: string;
  hole: number | null;
  manifest: TourManifest;
  scene: EmbedScene | null;
  trackUrl: string | null;
}): string {
  const { origin, slug, manifest, scene } = opts;
  const holes = scene?.holes ?? [];
  const startHole = holes.find((h) => h.number === opts.hole)?.number ?? holes[0]?.number ?? 1;
  const name = scene?.name ?? slug.replace(/-/g, " ");
  const sceneUrl = `/scenes/${encodeURIComponent(slug)}/scene.json`;
  const viewerSrc = `/viewer/?scene=${encodeURIComponent(sceneUrl)}&hole=${startHole}&mode=tee_ahead&chrome=1&embed=1`;
  const videoUrl = safeUrl(manifest.video?.url);
  const posterUrl = safeUrl(manifest.video?.poster);
  const strip = holes
    .map(
      (h) =>
        `<button type="button" class="hole" data-hole="${esc(h.number)}" aria-pressed="${h.number === startHole}" aria-label="Hole ${esc(h.number)}">${esc(h.number)}</button>`,
    )
    .join("");
  const cfg = scriptJson({ slug, trackUrl: opts.trackUrl, origin });

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(name)} · Course tour · Marker Golf</title>
<link rel="canonical" href="${esc(origin)}/embed/${esc(encodeURIComponent(slug))}">
<style>${BASE_CSS}
body{background:var(--paper)}
.wrap{display:flex;flex-direction:column;min-height:100vh}
header{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;padding:14px 16px 10px;border-bottom:1px solid var(--hair)}
.strip{display:flex;overflow-x:auto;border:1px solid var(--ink);scrollbar-width:none;margin:10px 16px 0;align-self:flex-start;max-width:calc(100% - 32px)}
.strip::-webkit-scrollbar{display:none}
.hole{flex:0 0 auto;width:38px;height:38px;border:0;border-right:1px solid var(--hair);font:300 15px/38px var(--font);letter-spacing:0;
  padding:0;position:relative;text-transform:none}
.hole:last-child{border-right:0}
.hole[aria-pressed=true]{background:var(--ink);color:var(--paper);font-weight:500}
.hole[aria-pressed=true]::after{content:"";position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--gold)}
.stage{position:relative;margin:10px 16px 0;border:1px solid var(--hair);flex:1;min-height:420px;background:#d3dde4}
.stage iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.video{margin:16px 16px 0;border:1px solid var(--hair)}
.video .cap{padding:10px 12px;border-bottom:1px solid var(--hair)}
.video video{display:block;width:100%;max-height:70vh;background:#000}
footer{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;margin-top:16px;border-top:1px solid var(--hair)}
footer a{font-size:10px;letter-spacing:2px;text-transform:uppercase;text-decoration:none}
footer a b{font-weight:500}footer a i{font-style:normal;color:var(--goldtext)}
</style></head>
<body><div class="wrap">
<header><div><div class="cap">Course tour</div><h1>${esc(name)}</h1></div></header>
${strip ? `<nav class="strip" aria-label="Holes">${strip}</nav>` : ""}
<div class="stage"><iframe id="viewer" src="${esc(viewerSrc)}" title="3D hole preview" allow="fullscreen" loading="eager"></iframe></div>
${
  videoUrl
    ? `<section class="video"><div class="cap">Drone tour</div><video controls playsinline preload="metadata" src="${esc(videoUrl)}"${posterUrl ? ` poster="${esc(posterUrl)}"` : ""}></video></section>`
    : ""
}
<footer><a href="https://markergolf.app" target="_blank" rel="noopener"><b>Powered by Marker</b> <i>Golf</i></a>
<span class="cap">3D from open data · © OpenStreetMap</span></footer>
</div>
<script>
(function(){
  var cfg = ${cfg};
  var frame = document.getElementById('viewer');
  var btns = Array.prototype.slice.call(document.querySelectorAll('.hole'));
  function mark(n){ btns.forEach(function(b){ b.setAttribute('aria-pressed', String(Number(b.dataset.hole) === n)); }); }
  btns.forEach(function(b){ b.addEventListener('click', function(){
    var n = Number(b.dataset.hole); mark(n);
    frame.contentWindow && frame.contentWindow.postMessage({ type: 'setView', hole: n, mode: 'tee_ahead' }, cfg.origin);
  }); });
  window.addEventListener('message', function(e){
    if (e.source !== frame.contentWindow) return;
    var d = e.data; if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) { return; } }
    if (d && d.type === 'viewChanged' && typeof d.hole === 'number') mark(d.hole);
  });
  if (cfg.trackUrl) {
    var body = JSON.stringify({ slug: cfg.slug });
    try {
      if (!(navigator.sendBeacon && navigator.sendBeacon(cfg.trackUrl, new Blob([body], { type: 'text/plain' }))))
        fetch(cfg.trackUrl, { method: 'POST', body: body, keepalive: true, mode: 'cors' }).catch(function(){});
    } catch (_) {}
  }
})();
</script>
</body></html>`;
}

// ------------------------------------------------------------------------------------ manage

const SUPABASE_ESM = "https://esm.sh/@supabase/supabase-js@2.49.4";

export function managePage(opts: { origin: string; supabaseUrl: string | null; supabaseAnonKey: string | null }): string {
  const cfg = scriptJson({ origin: opts.origin, url: opts.supabaseUrl, key: opts.supabaseAnonKey });
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Course dashboard · Marker Golf</title>
<style>${BASE_CSS}
.top{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 20px;background:var(--paper);border-bottom:1px solid var(--hair)}
.brand{font-size:11px;letter-spacing:2px;text-transform:uppercase;font-weight:500}.brand i{font-style:normal;color:var(--goldtext)}
main{max-width:980px;margin:0 auto;padding:20px}
.card{background:var(--paper);border:1px solid var(--hair);padding:18px 20px;margin-bottom:16px}
.card h2{margin-bottom:12px}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}
.row>label{flex:1;min-width:150px}
label .cap{display:block;margin-bottom:5px}
.msg{font-size:13px;color:var(--mute);margin-top:10px;min-height:1em}
.msg.err{color:#B3261E}
table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
th{font-size:10px;letter-spacing:1.4px;text-transform:uppercase;color:var(--mute);font-weight:500;text-align:left;padding:7px 8px;border-bottom:1px solid var(--ink)}
td{padding:8px;border-bottom:1px solid var(--hair);vertical-align:top}
td.n,th.n{text-align:right}
.spark{display:flex;align-items:flex-end;gap:1px;height:28px;min-width:120px}
.spark span{flex:1;background:var(--ink);min-height:1px}
.spark span.max{background:var(--gold)}
.list .item{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--hair)}
.list .item:last-child{border-bottom:0}
.item .t{font-size:14px;font-weight:500}.item .b{font-size:13px;color:var(--mute);margin-top:3px;white-space:pre-wrap;word-break:break-word}
.actions{display:flex;gap:6px;flex-shrink:0;align-items:flex-start}
.actions button{padding:7px 10px}
.pill{display:inline-block;font-size:10px;letter-spacing:1.3px;text-transform:uppercase;border:1px solid var(--hair);padding:3px 6px;margin-right:6px}
.pill.on{border-color:var(--gold);color:var(--goldtext)}
textarea.code{font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;height:110px;resize:vertical}
[hidden]{display:none!important}
</style></head>
<body>
<div class="top"><div class="brand">Marker <i>Golf</i> · Course dashboard</div>
<div class="row" id="who" hidden><span class="cap" id="who-email"></span><button type="button" id="signout">Sign out</button></div></div>
<main>
<section class="card" id="cfg-missing" hidden><h1>Dashboard not configured</h1>
<p class="msg">This worker needs SUPABASE_URL and SUPABASE_ANON_KEY set in its environment.</p></section>

<section class="card" id="signin" hidden><h1>Sign in</h1>
<p class="msg" style="margin:6px 0 14px">Course managers sign in with a one-time email link. No password.</p>
<form id="signin-form" class="row"><label><span class="cap">Email</span><input type="email" id="email" required autocomplete="email"></label>
<button class="primary" type="submit">Send sign-in link</button></form><p class="msg" id="signin-msg"></p></section>

<div id="app" hidden>
<section class="card"><div class="row"><label><span class="cap">Course</span><select id="course"></select></label></div>
<p class="msg" id="course-meta"></p></section>

<section class="card" id="analytics"><h2>Analytics</h2>
<form class="row" id="range"><label><span class="cap">From</span><input type="date" id="from"></label>
<label><span class="cap">To</span><input type="date" id="to"></label><button type="submit">Update</button></form>
<div style="overflow-x:auto;margin-top:14px"><table><thead><tr><th>Event</th><th>Channel</th><th class="n">Total</th><th>Daily</th></tr></thead>
<tbody id="an-body"></tbody></table></div><p class="msg" id="an-msg"></p></section>

<section class="card" id="notices"><h2>Course notices</h2>
<div class="list" id="notice-list"></div>
<form id="notice-form" style="margin-top:14px">
<div class="row"><label><span class="cap">Kind</span><select id="n-kind">
<option value="conditions">Conditions</option><option value="aeration">Aeration</option><option value="maintenance">Maintenance</option>
<option value="closure">Closure</option><option value="event">Event</option></select></label>
<label><span class="cap">Starts</span><input type="date" id="n-start" required></label>
<label><span class="cap">Ends (optional)</span><input type="date" id="n-end"></label></div>
<div class="row" style="margin-top:10px"><label><span class="cap">Title</span><input id="n-title" maxlength="80" required></label></div>
<div class="row" style="margin-top:10px"><label><span class="cap">Details</span><textarea id="n-body" maxlength="1000" rows="3"></textarea></label></div>
<div class="row" style="margin-top:10px"><button class="primary" type="submit" id="n-save">Post notice</button>
<button type="button" id="n-cancel" hidden>Cancel edit</button></div></form>
<p class="msg" id="n-msg"></p></section>

<section class="card" id="booking"><h2>Booking links</h2>
<p class="msg" style="margin:0 0 10px">Golfers book with your partners; Marker only links out.</p>
<div class="list" id="bc-list"></div>
<form id="bc-form" class="row" style="margin-top:14px"><label><span class="cap">Channel</span><select id="bc-channel">
<option value="course_site">Course website</option><option value="golfnow">GolfNow</option><option value="supreme_golf">Supreme Golf</option>
<option value="teeitup">TeeItUp</option><option value="foreup">foreUP</option><option value="chronogolf">Chronogolf</option>
<option value="lightspeed">Lightspeed</option><option value="ezlinks">EZLinks</option></select></label>
<label style="flex:2"><span class="cap">Booking URL</span><input type="url" id="bc-url" required placeholder="https://"></label>
<button class="primary" type="submit">Save link</button></form><p class="msg" id="bc-msg"></p></section>

<section class="card" id="embed"><h2>Embed on your website</h2>
<p class="msg" style="margin:0 0 10px" id="embed-note"></p>
<textarea class="code" id="embed-code" readonly></textarea>
<div class="row" style="margin-top:10px"><button type="button" id="embed-copy">Copy snippet</button>
<a class="btn" id="embed-open" target="_blank" rel="noopener">Preview</a></div></section>
</div>
</main>
<script type="module">
const CFG = ${cfg};
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; };
const msg = (id, text, err) => { const m = $(id); m.textContent = text || ''; m.classList.toggle('err', !!err); };
const ERRORS = { not_signed_in: 'Please sign in again.', not_manager: 'You do not manage this course.',
  feature_required: 'Analytics are part of the Tour and Pro plans.', invalid_range: 'Choose a range of up to one year.',
  invalid_channel: 'Unknown booking channel.' };
const explain = (e) => { const t = (e && (e.message || e.details)) || String(e); for (const k in ERRORS) if (t.includes(k)) return ERRORS[k]; return t; };
const iso = (d) => d.toISOString().slice(0, 10);

if (!CFG.url || !CFG.key) { $('cfg-missing').hidden = false; throw new Error('not configured'); }
const { createClient } = await import('${SUPABASE_ESM}');
const sb = createClient(CFG.url, CFG.key, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' } });

let courses = [], course = null, editing = null;

$('signin-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  msg('signin-msg', 'Sending…');
  const { error } = await sb.auth.signInWithOtp({ email: $('email').value.trim(), options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false } });
  msg('signin-msg', error ? explain(error) : 'Check your inbox for the sign-in link.', !!error);
});
$('signout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

async function onSession(session) {
  const signedIn = !!session;
  $('signin').hidden = signedIn; $('who').hidden = !signedIn; $('app').hidden = true;
  if (!signedIn) return;
  $('who-email').textContent = session.user.email || '';
  const { data, error } = await sb.rpc('my_managed_courses');
  if (error) { $('app').hidden = false; msg('course-meta', explain(error), true); return; }
  courses = data || [];
  const sel = $('course'); sel.replaceChildren();
  if (!courses.length) { $('app').hidden = false; msg('course-meta', 'No courses are linked to this account yet. Contact Marker to verify ownership.'); return; }
  for (const c of courses) { const o = el('option', null, c.name + (c.city ? ' · ' + c.city : '')); o.value = c.place_id; sel.append(o); }
  $('app').hidden = false;
  selectCourse(courses[0].place_id);
}
$('course').addEventListener('change', (e) => selectCourse(e.target.value));

function selectCourse(id) {
  course = courses.find((c) => c.place_id === id) || null;
  if (!course) return;
  const f = course.features || [];
  const meta = $('course-meta'); meta.replaceChildren();
  meta.append(el('span', 'pill' + (course.status === 'active' ? ' on' : ''), course.plan ? course.plan + ' · ' + (course.status || '') : 'No plan'));
  for (const k of f) meta.append(el('span', 'pill on', k.replace('_', ' ')));
  const today = new Date(); const from = new Date(today.getTime() - 29 * 864e5);
  $('from').value = iso(from); $('to').value = iso(today);
  $('n-start').value = iso(today);
  loadAnalytics(); loadNotices(); loadBooking(); renderEmbed();
}

// ---------------------------------------------------------------- analytics
$('range').addEventListener('submit', (e) => { e.preventDefault(); loadAnalytics(); });
async function loadAnalytics() {
  const body = $('an-body'); body.replaceChildren(); msg('an-msg', 'Loading…');
  const from = $('from').value, to = $('to').value;
  const { data, error } = await sb.rpc('course_analytics', { place: course.place_id, from_day: from, to_day: to });
  if (error) { msg('an-msg', explain(error), true); return; }
  const days = []; for (let d = new Date(from + 'T00:00:00Z'); iso(d) <= to; d = new Date(d.getTime() + 864e5)) days.push(iso(d));
  const groups = new Map();
  for (const r of data || []) {
    const key = r.kind + '|' + (r.channel || '');
    if (!groups.has(key)) groups.set(key, { kind: r.kind, channel: r.channel || '', byDay: new Map(), total: 0 });
    const g = groups.get(key); g.byDay.set(r.day, (g.byDay.get(r.day) || 0) + r.count); g.total += r.count;
  }
  if (!groups.size) { msg('an-msg', 'No events in this range yet.'); return; }
  msg('an-msg', 'Counts are anonymous and deduplicated per visitor per day.');
  for (const g of [...groups.values()].sort((a, b) => b.total - a.total)) {
    const tr = el('tr');
    tr.append(el('td', null, g.kind.replace(/_/g, ' ')), el('td', null, g.channel || '—'), el('td', 'n', g.total.toLocaleString()));
    const td = el('td'); const sp = el('div', 'spark');
    const vals = days.map((d) => g.byDay.get(d) || 0); const max = Math.max(1, ...vals);
    vals.forEach((v, i) => { const s = el('span', v === max && v > 0 ? 'max' : ''); s.style.height = Math.max(3, (v / max) * 100) + '%'; s.title = days[i] + ': ' + v; sp.append(s); });
    td.append(sp); tr.append(td); body.append(tr);
  }
}

// ---------------------------------------------------------------- notices
async function loadNotices() {
  const list = $('notice-list'); list.replaceChildren(); msg('n-msg', '');
  const can = (course.features || []).includes('condition_feed');
  $('notice-form').hidden = !can;
  if (!can) msg('n-msg', 'Posting notices is part of the Pro plan.');
  const { data, error } = await sb.from('course_notices').select('id,kind,title,body,starts_on,ends_on,created_at')
    .eq('place_id', course.place_id).order('starts_on', { ascending: false }).limit(50);
  if (error) { msg('n-msg', explain(error), true); return; }
  if (!data.length) list.append(el('p', 'msg', 'No current notices.'));
  for (const n of data) {
    const it = el('div', 'item'); const main = el('div');
    const t = el('div', 't'); t.append(el('span', 'pill', n.kind), document.createTextNode(n.title)); main.append(t);
    main.append(el('div', 'b', n.starts_on + (n.ends_on ? ' → ' + n.ends_on : '') + (n.body ? '\\n' + n.body : '')));
    it.append(main);
    if (can) {
      const act = el('div', 'actions');
      const e = el('button', null, 'Edit'); e.type = 'button'; e.onclick = () => startEdit(n);
      const d = el('button', null, 'Delete'); d.type = 'button';
      d.onclick = async () => { if (!confirm('Delete this notice?')) return; const { error } = await sb.from('course_notices').delete().eq('id', n.id); if (error) msg('n-msg', explain(error), true); else loadNotices(); };
      act.append(e, d); it.append(act);
    }
    list.append(it);
  }
}
function startEdit(n) {
  editing = n.id; $('n-kind').value = n.kind; $('n-title').value = n.title; $('n-body').value = n.body || '';
  $('n-start').value = n.starts_on; $('n-end').value = n.ends_on || ''; $('n-save').textContent = 'Save changes'; $('n-cancel').hidden = false;
}
function resetNotice() { editing = null; $('notice-form').reset(); $('n-start').value = iso(new Date()); $('n-save').textContent = 'Post notice'; $('n-cancel').hidden = true; }
$('n-cancel').addEventListener('click', resetNotice);
$('notice-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const row = { kind: $('n-kind').value, title: $('n-title').value.trim().slice(0, 80), body: $('n-body').value.trim().slice(0, 1000),
    starts_on: $('n-start').value, ends_on: $('n-end').value || null };
  const q = editing ? sb.from('course_notices').update(row).eq('id', editing)
    : sb.from('course_notices').insert({ ...row, place_id: course.place_id, author_id: (await sb.auth.getUser()).data.user.id });
  const { error } = await q;
  if (error) { msg('n-msg', explain(error), true); return; }
  resetNotice(); loadNotices(); msg('n-msg', 'Saved.');
});

// ---------------------------------------------------------------- booking channels
async function loadBooking() {
  const list = $('bc-list'); list.replaceChildren(); msg('bc-msg', '');
  const { data, error } = await sb.from('booking_channels').select('channel,url,source').eq('place_id', course.place_id).order('channel');
  if (error) { msg('bc-msg', explain(error), true); return; }
  if (!data.length) list.append(el('p', 'msg', 'No booking links yet.'));
  for (const b of data) {
    const it = el('div', 'item'); const main = el('div');
    const t = el('div', 't'); t.append(el('span', 'pill', b.source), document.createTextNode(b.channel.replace('_', ' ')));
    main.append(t, el('div', 'b', b.url)); it.append(main);
    const act = el('div', 'actions');
    const e = el('button', null, 'Edit'); e.type = 'button'; e.onclick = () => { $('bc-channel').value = b.channel; $('bc-url').value = b.url; };
    const d = el('button', null, 'Remove'); d.type = 'button';
    d.onclick = async () => { const { error } = await sb.rpc('remove_booking_channel', { place: course.place_id, channel: b.channel }); if (error) msg('bc-msg', explain(error), true); else loadBooking(); };
    act.append(e, d); it.append(act); list.append(it);
  }
}
$('bc-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const url = $('bc-url').value.trim();
  if (!/^https:\\/\\//i.test(url)) { msg('bc-msg', 'Use an https:// link.', true); return; }
  const { error } = await sb.rpc('set_booking_channel', { place: course.place_id, channel: $('bc-channel').value, url });
  if (error) { msg('bc-msg', explain(error), true); return; }
  $('bc-form').reset(); loadBooking(); msg('bc-msg', 'Saved.');
});

// ---------------------------------------------------------------- embed snippet
function renderEmbed() {
  const src = CFG.origin + '/embed/' + encodeURIComponent(course.slug || '');
  const code = '<iframe src="' + src + '" width="100%" height="760" style="border:0;max-width:1100px" loading="lazy" allow="fullscreen; autoplay" title="Course tour · Marker Golf"></iframe>';
  $('embed-code').value = code; $('embed-open').href = src;
  const can = (course.features || []).includes('embed');
  $('embed-note').textContent = can ? 'Paste this where the tour should appear. Add ?hole=7 to the src to open a specific hole. The page shows once your tour is published.'
    : 'Embedding is part of the Tour and Pro plans.';
}
$('embed-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('embed-code').value); $('embed-copy').textContent = 'Copied'; } catch { $('embed-code').select(); } });

sb.auth.onAuthStateChange((_e, session) => { setTimeout(() => onSession(session), 0); });
const { data: { session } } = await sb.auth.getSession();
onSession(session);
</script>
</body></html>`;
}
