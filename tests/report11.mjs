// ตารางผลทดสอบ Phase 11 จาก <dir>/*-phase11.json → docs/PHASE11_REPORT.md (<!--RESULTS11-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase11.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase11.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase11.mjs\` — ขึ้นรถไฟด้วยการแตะปุ่มจริงบนชานชาลา, กดปุ่มมุมกล้อง/ความเร็ว/ข้าม บนหน้าจอนั่งรถไฟ (R2 ตั้งบัตรไว้ในกระเป๋าก่อน — การซื้อบัตรทดสอบใน Phase 2/10; ช่วงวิ่งยาวใช้ setTimeScale เร่งเวลาจำลอง)\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const r1 = get(m, 'R1'), r2 = get(m, 'R2'), r4 = get(m, 'R4'), r5 = get(m, 'R5');
  t += `- ${n}: ระยะตามราง ${r1.tracks?.[0]?.len} ม. (เส้นตรง ${r1.straight} ม.) · สถานีระหว่างทาง ${(r1.tracks?.[0]?.stops ?? []).slice(1, -1).join(', ')} · อาคาร OSM ในฉาก ${r2.buildings} หลัง (${r2.triangles} สามเหลี่ยม) · จอดระหว่างทาง: “${r4.stopText ?? ''}” · ขากลับสถานีถัดไป: ${(r5.next ?? '').slice(0, 40)}\n`;
}
const rp = process.env.DOC11 || 'docs/PHASE11_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS11-->[\s\S]*<!--\/RESULTS11-->/, '<!--RESULTS11-->\n' + t + '<!--/RESULTS11-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 11[\s\S]*?(?=\n# ผลทดสอบ Phase 12|$)/, '') + '\n# ผลทดสอบ Phase 11\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p11-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
