// ตารางผลทดสอบ Phase 4 จาก <dir>/*-phase4.json → docs/PHASE4_REPORT.md (<!--RESULTS4-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase4.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase4.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase4.mjs\` อินพุตจริง: แผนที่ (M/แตะเมนู) → รายการจุดหมาย, ปุ่ม F/แตะปุ่มคำสั่ง, คลิกปุ่มในเมนูซื้อของ/รอรถ\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const r1 = get(m, 'R1'), r3 = get(m, 'R3'), r4 = get(m, 'R4');
  t += `- ${n}: แผงค้า ${r1.stalls} แผง แม่ค้า ${r1.vendors} คน · เงิน ${JSON.stringify(r1.money)} · รถเมล์: ลงห่างป้าย ${r3.dOff} ม., รถจอดป้าย ${r3.stats?.stopsServed ?? '-'} ครั้ง, จำนวนเฟรมที่จอดรอไฟแดง ${r3.stats?.stopsForRed ?? "-"} · เมชตัวละคร ${r4.heroMeshes} · draw calls ${r4.calls} · CPU (JS) เฉลี่ย ${r4.cpuMsAvg?.toFixed?.(1)} ms\n`;
}
t += `\n> SwiftShader (ไม่มี GPU) — FPS ไม่ใช่ค่าบนอุปกรณ์จริง; ช่วงเดินไกล/รอรถใช้ \`setTimeScale(4–6)\` และวางรถเมล์คันถัดไปไว้ก่อนถึงป้าย 60 ม. (\`setBusTime\`) เพื่อไม่ต้องรอรอบ\n`;
const rp = process.env.DOC4 || 'docs/PHASE4_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS4-->[\s\S]*<!--\/RESULTS4-->/, '<!--RESULTS4-->\n' + t + '<!--/RESULTS4-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 4[\s\S]*?(?=\n# ผลทดสอบ Phase 5|$)/, '') + '\n# ผลทดสอบ Phase 4\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p4-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
