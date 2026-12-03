// ตารางผลทดสอบ Phase 8 จาก <dir>/*-phase8.json → docs/PHASE8_REPORT.md (<!--RESULTS8-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase8.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase8.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase8.mjs\` — W1–W2 เรียกข้อมูลสภาพอากาศสดจริงผ่านเครือข่าย, W4 แตะ/คลิกแผนที่จริงเพื่อวัดระยะ, W5 ใช้คำตอบ Open-Meteo ที่บันทึกไว้ (ฝน/พายุ/หมอก/แจ่มใส) เพราะสภาพอากาศจริงขณะทดสอบมีแบบเดียว\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const w1 = get(m, 'W1'), w2 = get(m, 'W2'), w4 = get(m, 'W4');
  t += `- ${n}: สภาพอากาศสด ${w1.live?.desc ?? '-'} ${w1.live?.tempC ?? '-'}°C เมฆ ${w1.live?.cloud ?? '-'}% (ข้อมูลเวลา ${w1.live?.time ?? '-'}; ชุดทดสอบดึงแยกได้ ${w1.reference?.temperature_2m ?? '-'}°C) · เวลาในเกม ${w2.gameClock} / เวลาไทย ${w2.bangkok} · ดวงอาทิตย์สูง ${w2.sunElevationDeg}° ทิศ ${w2.sunAzimuthDeg}° · วัดระยะบนแผนที่: ในเกม ${w4.gameM} ม. / geodesic ${w4.geodesicM} ม. (คลาดเคลื่อน ${w4.errPct}%)\n`;
}
const rp = process.env.DOC8 || 'docs/PHASE8_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS8-->[\s\S]*<!--\/RESULTS8-->/, '<!--RESULTS8-->\n' + t + '<!--/RESULTS8-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 8[\s\S]*?(?=\n# ผลทดสอบ Phase 9|$)/, '') + '\n# ผลทดสอบ Phase 8\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p8-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
