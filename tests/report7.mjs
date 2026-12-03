// ตารางผลทดสอบ Phase 7 จาก <dir>/*-phase7.json → docs/PHASE7_REPORT.md (<!--RESULTS7-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase7.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase7.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase7.mjs\` เปิดย่านบางปู (\`?area=bangpu\`) เดินด้วยระบบนำทางจริงไปวิทยาลัย และกดปุ่มเดินทางข้ามย่านในหน้าแผนที่ประเทศ (แตะ/คลิกจริง)\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const a1 = get(m, 'A1'), a2 = get(m, 'A2'), a3 = get(m, 'A3'), a4 = get(m, 'A4');
  t += `- ${n}: บางปู ${a1.chunks} chunk, อาคาร OSM ${a1.osmBuildings} หลัง + สร้างเติม ${a1.generated} หลัง, จุดหมาย ${a1.dests?.length} แห่ง · รถเมล์ ${(a3.lines ?? []).map(l => `${l.ref} (${l.stops} ป้าย)`).join(', ')} · นั่งเก้าอี้ห้องเรียนชั้น ${(a2.inside?.level ?? 0) + 1} · เดินทางข้ามย่าน: ปุ่ม “${a4.btnText}” หักเงิน ฿${a4.fare} เวลาในเกม +${a4.minutes} นาที\n`;
}
const rp = process.env.DOC7 || 'docs/PHASE7_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS7-->[\s\S]*<!--\/RESULTS7-->/, '<!--RESULTS7-->\n' + t + '<!--/RESULTS7-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 7[\s\S]*?(?=\n# ผลทดสอบ Phase 8|$)/, '') + '\n# ผลทดสอบ Phase 7\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p7-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
