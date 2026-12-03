// ตารางผลทดสอบ Phase 9 จาก <dir>/*-phase9.json → docs/PHASE9_REPORT.md (<!--RESULTS9-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase9.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase9.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase9.mjs\` — ขึ้นรถไฟจริงจากชานชาลาปากน้ำด้วยการแตะปุ่ม, เดินด้วยระบบนำทางจริงในสำโรง, แตะปุ่มกลับปากน้ำ และเปิดแผนที่ประเทศ (ตั้งบัตรโดยสารไว้ในกระเป๋าก่อนเริ่ม — การซื้อบัตรทดสอบแล้วใน Phase 2)\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const y1 = get(m, 'Y1'), y2 = get(m, 'Y2'), y3 = get(m, 'Y3'), y4 = get(m, 'Y4'), y5 = get(m, 'Y5');
  t += `- ${n}: สำโรง อาคาร OSM ${y2.osmBuildings} หลัง + สร้างเติม ${y2.generated} หลัง · ปุ่มบนชานชาลา “${(y1.promptText ?? '').replace(/^F /, '')}” · สถานี→ตลาด ~${y3.pathCostM} ม. · กลับปากน้ำ ค่าโดยสาร ฿${y4.fare} · ปุ่มเดินทาง: ${(y5.btns ?? []).join(' / ')}\n`;
}
const rp = process.env.DOC9 || 'docs/PHASE9_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS9-->[\s\S]*<!--\/RESULTS9-->/, '<!--RESULTS9-->\n' + t + '<!--/RESULTS9-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 9[\s\S]*?(?=\n# ผลทดสอบ Phase 10|$)/, '') + '\n# ผลทดสอบ Phase 9\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p9-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
