// ตารางผลทดสอบ Phase 3 จาก <dir>/*-phase3.json → docs/PHASE3_REPORT.md (<!--RESULTS3-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase3.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase3.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase3.mjs\` (Playwright + Google Chrome) อินพุตจริง: เปิดแผนที่ด้วยปุ่ม M หรือแตะเมนู แล้วเลือกจุดหมายในรายการ\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const q2 = get(m, 'Q2'), q4 = get(m, 'Q4'), q5 = get(m, 'Q5');
  t += `- ${n}: รอเรือ ~${q2.waitS ?? '-'} วินาทีจริง (เร่งเวลา 8×) · ระยะผู้เล่นจากดาดฟ้าเรือ ${q2.onBoat?.dist?.toFixed?.(1) ?? '-'} ม. · จบห่างเจดีย์ ${q2.nearChedi ?? '-'} ม. · เงิน ${JSON.stringify(q2.money)} (ค่าเรือ ฿10, รางวัลภารกิจ ฿20)` +
    ` · คนเดินเช้า ${q4.morning?.walkers ?? '-'} / ตี 2 ${q4.night?.walkers ?? '-'} · NPC รอไฟคนข้าม ${(q4.morning?.pedWaits ?? 0) + (q4.night?.pedWaits ?? 0)} เฟรม · draw calls ${q5.calls} · CPU (JS) เฉลี่ย ${q5.cpuMsAvg?.toFixed?.(1)} ms\n`;
}
t += `\n> SwiftShader (ไม่มี GPU) — FPS ไม่ใช่ค่าบนอุปกรณ์จริง; ช่วงรอ/ข้ามแม่น้ำ/เดินไกลใช้ \`setTimeScale(4–8)\`\n`;
const rp = process.env.DOC3 || 'docs/PHASE3_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS3-->[\s\S]*<!--\/RESULTS3-->/, '<!--RESULTS3-->\n' + t + '<!--/RESULTS3-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 3[\s\S]*?(?=\n# ผลทดสอบ Phase 4|$)/, '') + '\n# ผลทดสอบ Phase 3\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p3-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
