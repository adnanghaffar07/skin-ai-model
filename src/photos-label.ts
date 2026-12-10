// Makes a labelling page for a folder of photos: label.html. A reviewer (ideally a dermatologist) opens it in a browser,
// picks a level for each finding on each photo, and downloads labels.csv. Then: npm run photos:sweep -- <folder> scores the model against it.
// Usage: npm run photos:label -- [folder, default test-photos-hd]
import { readdirSync, writeFileSync } from 'node:fs';
import { FEATURES } from './sweep-score.ts';

const dir = process.argv[2] ?? 'test-photos-hd';
const files = readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
if (!files.length) { console.error(`No photos in ${dir}.`); process.exit(1); }

const HELP: Record<(typeof FEATURES)[number], string> = {
  blemishes: 'Breakouts: red or swollen bumps, pimples, pus spots',
  redness: 'Redness or irritated-looking colour change (on deeper skin it can look darker, purplish or ashen)',
  pigmentation: 'Small distinct dark spots (not freckles or moles)',
  dark_circles: 'Skin under the eyes clearly darker than the cheek, on both sides',
  texture: 'Uneven, bumpy or rough skin surface',
  oiliness: 'Shine: small bright patches on forehead, nose, cheeks (not flash glare)',
  dryness: 'Flaking or dry patches',
  comedones: 'Blackheads (small dark dots) or whiteheads (small flesh/white bumps), not inflamed',
  enlarged_pores: 'Pores clearly visible and widened, mostly nose and cheeks',
  fine_lines: 'Thin shallow creases around eyes, forehead or mouth (not deep folds, not smile lines)',
  pigment_patches: 'Larger, flat, darker areas with soft edges (cheeks, upper lip, forehead)',
};

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Clara photo labelling</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { font-family: system-ui, sans-serif; margin: 0; background: #f6f1ef; color: #2b2024; }
  header { position: sticky; top: 0; background: #fff; border-bottom: 1px solid #ddd; padding: 10px 16px; z-index: 2; }
  header h1 { font-size: 17px; margin: 0 0 4px; }
  .guide { font-size: 13px; color: #555; margin: 4px 0; }
  .bar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-top: 6px; }
  button, input[type=file]::file-selector-button { background: #8b5a6a; color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; font-size: 14px; cursor: pointer; }
  .card { display: flex; gap: 16px; background: #fff; margin: 14px 16px; padding: 12px; border-radius: 12px; flex-wrap: wrap; }
  .card.done { outline: 2px solid #6aa36a; }
  .photo { flex: 0 0 auto; }
  .photo img { max-height: 460px; max-width: 100%; border-radius: 8px; cursor: zoom-in; }
  .fields { flex: 1 1 380px; }
  .row { display: grid; grid-template-columns: 1fr 130px; gap: 8px; align-items: center; padding: 4px 0; border-bottom: 1px solid #f0e8e8; }
  .row b { font-size: 14px; } .row span { display: block; font-size: 12px; color: #666; }
  select { font-size: 14px; padding: 5px; }
  .name { font-size: 13px; color: #888; margin-bottom: 6px; }
</style></head><body>
<header>
  <h1>Clara skin photo labelling</h1>
  <div class="guide"><b>none</b> = not visible &nbsp; <b>mild</b> = faint or a small area &nbsp; <b>moderate</b> = clearly visible in several places or one clear area &nbsp; <b>marked</b> = strong or widespread &nbsp; <b>unclear</b> = cannot tell from this photo. Judge every skin tone the same way. Leave a finding as "-" if unsure whether to label it.</div>
  <div class="bar">
    <label>Reviewer name: <input id="reviewer" placeholder="name or initials"></label>
    <span id="progress"></span>
    <button id="download">Download labels.csv</button>
    <label>Continue from a saved file: <input type="file" id="load" accept=".csv"></label>
  </div>
  <div class="guide">Work is kept in this browser automatically. Download often, then save labels.csv into the photo folder (next to the photos).</div>
</header>
<div id="list"></div>
<script>
var FILES = ${JSON.stringify(files)};
var FEATURES = ${JSON.stringify(FEATURES)};
var HELP = ${JSON.stringify(HELP)};
var LEVELS = ['', 'none', 'mild', 'moderate', 'marked', 'unclear'];
var KEY = 'clara-labels:' + location.pathname;
var data = {};
try { data = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { data = {}; }
var reviewerBox = document.getElementById('reviewer');
try { reviewerBox.value = localStorage.getItem(KEY + ':reviewer') || ''; } catch (e) {}
function save() { try { localStorage.setItem(KEY, JSON.stringify(data)); localStorage.setItem(KEY + ':reviewer', reviewerBox.value); } catch (e) {} }
function doneCount() { return FILES.filter(function (f) { return FEATURES.every(function (x) { return data[f] && data[f][x]; }); }).length; }
function refresh() {
  document.getElementById('progress').textContent = doneCount() + ' of ' + FILES.length + ' photos fully labelled';
  FILES.forEach(function (f, i) {
    var c = document.getElementById('card' + i);
    if (c) c.className = 'card' + (FEATURES.every(function (x) { return data[f] && data[f][x]; }) ? ' done' : '');
  });
}
var list = document.getElementById('list');
FILES.forEach(function (file, i) {
  var card = document.createElement('div'); card.id = 'card' + i; card.className = 'card';
  var photo = document.createElement('div'); photo.className = 'photo';
  var img = document.createElement('img'); img.src = encodeURIComponent(file); img.alt = file;
  img.onclick = function () { window.open(img.src, '_blank'); };
  var nm = document.createElement('div'); nm.className = 'name'; nm.textContent = (i + 1) + ' / ' + FILES.length + '  ' + file;
  photo.appendChild(nm); photo.appendChild(img);
  var fields = document.createElement('div'); fields.className = 'fields';
  FEATURES.forEach(function (f) {
    var row = document.createElement('div'); row.className = 'row';
    var lab = document.createElement('div'); lab.innerHTML = '<b>' + f.replace(/_/g, ' ') + '</b><span>' + HELP[f] + '</span>';
    var sel = document.createElement('select');
    LEVELS.forEach(function (l) { var o = document.createElement('option'); o.value = l; o.textContent = l || '-'; sel.appendChild(o); });
    sel.value = (data[file] && data[file][f]) || '';
    sel.onchange = function () { data[file] = data[file] || {}; data[file][f] = sel.value; save(); refresh(); };
    row.appendChild(lab); row.appendChild(sel); fields.appendChild(row);
  });
  card.appendChild(photo); card.appendChild(fields); list.appendChild(card);
});
reviewerBox.oninput = save;
document.getElementById('download').onclick = function () {
  var head = ['file', 'reviewer'].concat(FEATURES.map(function (f) { return f + '_truth'; }));
  var who = reviewerBox.value.replace(/[,\\n\\r]/g, ' ');
  var lines = [head.join(',')].concat(FILES.map(function (file) {
    return [file, who].concat(FEATURES.map(function (f) { return (data[file] && data[file][f]) || ''; })).join(',');
  }));
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\\n') + '\\n'], { type: 'text/csv' }));
  a.download = 'labels.csv'; a.click();
};
document.getElementById('load').onchange = function (ev) {
  var f = ev.target.files[0]; if (!f) return;
  var r = new FileReader();
  r.onload = function () {
    var lines = String(r.result).trim().split(/\\r?\\n/); var head = lines.shift().split(',');
    lines.forEach(function (l) {
      var c = l.split(','); var row = {}; head.forEach(function (h, k) { row[h] = (c[k] || '').trim(); });
      if (!row.file || FILES.indexOf(row.file) < 0) return;
      data[row.file] = data[row.file] || {};
      FEATURES.forEach(function (x) { if (row[x + '_truth']) data[row.file][x] = row[x + '_truth']; });
      if (row.reviewer && !reviewerBox.value) reviewerBox.value = row.reviewer;
    });
    save(); location.reload();
  };
  r.readAsText(f);
};
refresh();
</script></body></html>
`;
writeFileSync(`${dir}/label.html`, html);
console.log(`Made ${dir}/label.html for ${files.length} photos.\nOpen it in a browser (double-click). The reviewer picks a level per finding, then clicks "Download labels.csv" and saves it as ${dir}/labels.csv.\nThen run: npm run photos:sweep -- ${dir}`);
