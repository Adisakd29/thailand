// ตารางผลทดสอบ Phase 14 จาก <dir>/*-phase14.json → docs/PHASE14_REPORT.md (<!--RESULTS14-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase14.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase14.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase14.mjs\` — เดินทางจากสำโรงด้วยปุ่มในแผนที่ประเทศ, เดินด้วยระบบนำทางจริง, ไหว้ที่ศาลด้วยปุ่ม/คีย์ F, เข้าร้านอาหาร, ไปวัด/ป้อม, และนั่งเรือข้ามฟากจริง (เร่งเวลาจำลองระหว่างรอ/เดิน)\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const k1 = get(m, 'K1'), k2 = get(m, 'K2'), k3 = get(m, 'K3');
  t += `- ${n}: อาคาร OSM ${k1.stats?.osmBuildings} หลัง / สร้างเติม ${k1.stats?.generatedBuildings} หลัง · พื้นที่เดินได้ ${Math.round((k1.stats?.walkableM2 ?? 0) / 1000)} พัน ตร.ม. · ปุ่มเดินทาง “${k2.button}” · ป้ายที่มาถึง: ${k2.arrivalName} · จุดไหว้: ${k3.altar}\n`;
}
const rp = process.env.DOC14 || 'docs/PHASE14_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS14-->[\s\S]*<!--\/RESULTS14-->/, '<!--RESULTS14-->\n' + t + '<!--/RESULTS14-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 14[\s\S]*?(?=\n# ผลทดสอบ Phase 15|$)/, '') + '\n# ผลทดสอบ Phase 14\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p14-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
