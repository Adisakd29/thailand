// ตารางผลทดสอบ Phase 6 จาก <dir>/*-phase6.json → docs/PHASE6_REPORT.md (<!--RESULTS6-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase6.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase6.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase6.mjs\` เปิดเกมปกติ (โหลดโมเดล) และเปิดซ้ำด้วย \`?models=0\` (โหมดสำรอง) แล้วตรวจโครงกระดูก/ท่าทาง/รถ ผ่าน API ทดสอบ + เดินด้วยอินพุต\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const m1 = get(m, 'M1'), m2 = get(m, 'M2'), m3 = get(m, 'M3'), m4 = get(m, 'M4'), m6 = get(m, 'M6');
  t += `- ${n}: ผู้เล่น ${m1.heroTris} สามเหลี่ยม, กระดูก ${m1.bones?.length} ชิ้น · ขาแกว่ง ${m2.thighSwingRad} rad, หัวเข่าเคลื่อน ${m2.kneeTravelM} ม. · NPC ${m3.n} คน (${m1.variants?.length} แบบ, เมชต่อคน ${m3.meshes?.join(',')}, ชุดสี ${m3.palettes}) · รถวิ่ง ${m4.traffic} คัน (${(m4.trafficKinds ?? []).join(', ')}) · ภาระเรนเดอร์ ณ จุดเดียวกัน: โมเดลใหม่ ${m6.models?.calls} draw calls / ${Math.round((m6.models?.tris ?? 0) / 1000)}k สามเหลี่ยม vs รูปทรงเดิม ${m6.fallback?.calls} / ${Math.round((m6.fallback?.tris ?? 0) / 1000)}k\n`;
}
t += `\n> SwiftShader (ไม่มี GPU) — จำนวน draw call/สามเหลี่ยมเทียบกันได้ แต่ FPS ไม่ใช่ค่าบนอุปกรณ์จริง; จำนวนรถ/NPC ในภาพขึ้นกับจังหวะสุ่ม จึงเทียบสองโหมดได้คร่าว ๆ\n`;
const rp = process.env.DOC6 || 'docs/PHASE6_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS6-->[\s\S]*<!--\/RESULTS6-->/, '<!--RESULTS6-->\n' + t + '<!--/RESULTS6-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 6[\s\S]*?(?=\n# ผลทดสอบ Phase 7|$)/, '') + '\n# ผลทดสอบ Phase 6\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p6-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
