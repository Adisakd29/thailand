// ตารางผลทดสอบ Phase 10 จาก <dir>/*-phase10.json → docs/PHASE10_REPORT.md (<!--RESULTS10-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase10.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase10.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase10.mjs\` — เริ่มเกมใหม่ที่สำโรง, ซื้อบัตรที่ตู้ด้วย UI จริง, เดินด้วยระบบนำทางจริงขึ้นบันไดสถานี, แตะปุ่มขึ้นรถไฟบนชานชาลา (Z5 ตั้งบัตรไว้ในกระเป๋าก่อน เพราะการซื้อบัตรทดสอบแล้วใน Z2)\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const z2 = get(m, 'Z2'), z3 = get(m, 'Z3'), z5 = get(m, 'Z5');
  t += `- ${n}: ซื้อบัตร ฿${z2.spent} · ขึ้นถึงชานชาลาสูง ${z2.y} ม. (เปลี่ยนความสูงสูงสุดต่อเฟรม ${z2.maxDyPerFrame} ม.) · ปุ่มบนชานชาลาสำโรง “${(z3.prompt ?? '').replace(/^F /, '')}” → ลงที่ ${z3.region} ชั้น ${z3.level} · ปุ่มบนชานชาลาปากน้ำ “${(z5.prompt ?? '').replace(/^F /, '')}” → ${z5.region} แล้วเดินถึงตลาด: ${z5.inMarket ? 'ถึง' : 'ไม่ถึง'}\n`;
}
const rp = process.env.DOC10 || 'docs/PHASE10_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS10-->[\s\S]*<!--\/RESULTS10-->/, '<!--RESULTS10-->\n' + t + '<!--/RESULTS10-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 10[\s\S]*?(?=\n# ผลทดสอบ Phase 11|$)/, '') + '\n# ผลทดสอบ Phase 10\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p10-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
