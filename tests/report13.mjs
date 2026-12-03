// ตารางผลทดสอบ Phase 13 จาก <dir>/*-phase13.json → docs/PHASE13_REPORT.md (<!--RESULTS13-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase13.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase13.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase13.mjs\` — เข้าชั้นจังหวัดที่สำโรง วัดเวลาสร้างไทล์บนเธรดหลัก/ใน Worker, ตรวจรถคันอื่นบนกราฟถนน, และขับเองบนทางพิเศษบูรพาวิถีด้วยคีย์ W / ปุ่ม ▲ (วางรถบนทางยกระดับด้วย test API เพราะการขับไปถึงตามถนนทดสอบแล้วใน Phase 12)\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const b1 = get(m, 'B1'), b2 = get(m, 'B2'), b3 = get(m, 'B3'), b4 = get(m, 'B4');
  t += `- ${n}: ช่วงถนนยกระดับ ≥ 6 ม. ${b1.elevatedEdges} ช่วง (บูรพาวิถีสูงสุด ${b1.buraphaMaxY} ม.) · ไทล์ ${b2.tiles} ไทล์: เธรดหลักมัธยฐาน ${b2.mainMedianMs} มส. สูงสุด ${b2.mainMaxMs} มส. / ใน Worker มัธยฐาน ${b2.workerMedianMs} มส. สูงสุด ${b2.workerMaxMs} มส. · รถคันอื่น ${b3.count} คัน (วิ่งอยู่ ${b3.moving}) · บนทางด่วน y = ${(b4.samples ?? []).map(x => x.y).join(', ')} ม.\n`;
}
const rp = process.env.DOC13 || 'docs/PHASE13_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS13-->[\s\S]*<!--\/RESULTS13-->/, '<!--RESULTS13-->\n' + t + '<!--/RESULTS13-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 13[\s\S]*?(?=\n# ผลทดสอบ Phase 14|$)/, '') + '\n# ผลทดสอบ Phase 13\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p13-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
