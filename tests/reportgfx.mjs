// ตารางผลวัดกราฟิก + ผลทดสอบ → docs/GFX_PHASE1_REPORT.md (<!--BENCH-->, <!--GFXTEST-->)
import fs from 'node:fs';
const rp = process.env.REPORT || 'docs/GFX_PHASE1_REPORT.md'; const REG = process.env.REGDIR || 'test-output/reg'; let r = fs.readFileSync(rp, 'utf8');
const load = f => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { results: [], errors: [] };
let t = '';
for (const dev of ['desktop', 'mobile']) {
  const rows = [...load(`docs/gfx/before-${dev}.json`).results, ...load(`docs/gfx/after-${dev}.json`).results];
  t += `\n**${dev === 'desktop' ? 'คอม 1280×720' : 'มือถือ Pixel 7 (412×915, DPR 2.625)'}** — เวลาต่อเฟรม (มัธยฐาน / p95, ms) · draw calls · สามเหลี่ยม · เท็กซ์เจอร์บน GPU · JS heap (MB)\n\n`;
  t += '| รุ่น/ระดับ | มุม | เฟรม มัธยฐาน | p95 | ≈FPS | draw calls | สามเหลี่ยม | textures | heap MB |\n|---|---|---|---|---|---|---|---|---|\n';
  for (const x of rows) t += `| ${x.tag === 'before' ? 'ก่อน (เดิม)' : 'หลัง · ' + (x.gfx?.preset === 'auto' ? 'auto→' + (x.gfx?.values?.tex === 'basic' ? 'low' : '?') : x.preset)} | ${x.view} | ${x.medianMs} | ${x.p95Ms} | ${(1000 / x.medianMs).toFixed(1)} | ${x.calls} | ${x.triangles.toLocaleString('en')} | ${x.textures} | ${x.heapMB} |\n`;
  const errs = [...load(`docs/gfx/before-${dev}.json`).errors, ...load(`docs/gfx/after-${dev}.json`).errors];
  t += `\nข้อผิดพลาดในหน้าเว็บระหว่างวัด: ${errs.length ? errs.join('; ') : 'ไม่มี'}\n`;
}
r = r.replace(/<!--BENCH-->[\s\S]*<!--\/BENCH-->/, '<!--BENCH-->\n' + t + '<!--/BENCH-->');
let g = '| ข้อ | ' + ['desktop', 'mobile', 'ipad'].join(' | ') + ' |\n|---|---|---|---|\n';
const G = Object.fromEntries(['desktop', 'mobile', 'ipad'].map(m => [m, load(`test-output/${m}-gfx1.json`).results]));
const ids = [...new Set(Object.values(G).flatMap(x => x.map(y => y.id)))];
for (const id of ids) g += `| ${id} | ${['desktop', 'mobile', 'ipad'].map(m => { const x = G[m].find(y => y.id === id); return x ? (x.pass ? '✅' : '❌') : '—'; }).join(' | ')} |\n`;
g += `| **รวม** | ${['desktop', 'mobile', 'ipad'].map(m => `**${G[m].filter(x => x.pass).length}/${G[m].length}**`).join(' | ')} |\n`;
r = r.replace(/<!--GFXTEST-->[\s\S]*<!--\/GFXTEST-->/, '<!--GFXTEST-->\n' + g + '<!--/GFXTEST-->');
fs.writeFileSync(rp, r); console.log(t + '\n' + g);
// regression: test-output/reg/<mode>-phaseN.json (+ walk-test log summary passed in env WALK as "desktop:4/7,mobile:..")
{
  const modes = ['desktop', 'mobile', 'ipad']; let t = '| ชุดทดสอบ | คอม | มือถือ Pixel 7 | iPad Pro 11 |\n|---|---|---|---|\n'; const tot = { desktop: [0, 0], mobile: [0, 0], ipad: [0, 0] };
  for (let n = 2; n <= 14; n++) {
    t += `| tests/phase${n}.mjs | ${modes.map(m => { const f = `${REG}/${m}-phase${n}.json`; if (!fs.existsSync(f)) return '—'; const r = JSON.parse(fs.readFileSync(f, 'utf8')).results; const ok = r.filter(x => x.ok ?? x.pass).length; tot[m][0] += ok; tot[m][1] += r.length; return `${ok}/${r.length}${ok === r.length ? ' ✅' : ' ❌'}`; }).join(' | ')} |\n`;
  }
  t += `| **รวม Phase 2–14** | ${modes.map(m => `**${tot[m][0]}/${tot[m][1]}**`).join(' | ')} |\n`;
  if (process.env.WALK) t += `| tests/walk-test.mjs (ชุด Phase 1) | ${process.env.WALK.split(',').join(' | ')} |\n`;
  let r2 = fs.readFileSync(rp, 'utf8'); r2 = r2.replace(/<!--REGRESSION-->[\s\S]*<!--\/REGRESSION-->/, '<!--REGRESSION-->\n' + t + '<!--/REGRESSION-->'); fs.writeFileSync(rp, r2); console.log(t);
}
