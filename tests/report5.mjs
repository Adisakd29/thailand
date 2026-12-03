// ตารางผลทดสอบ Phase 5 จาก <dir>/*-phase5.json → docs/PHASE5_REPORT.md (<!--RESULTS5-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase5.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase5.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase5.mjs\` อินพุตจริง: เมนูตั้งค่า → ปุ่มทดสอบประสิทธิภาพ/ช่องติ๊ก, แผนที่ → จุดหมาย → เลือกวิธีเดินทาง\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const s1 = get(m, 'S1'), s2 = get(m, 'S2'), s3 = get(m, 'S3'), s4 = get(m, 'S4');
  t += `- ${n}: ทดสอบประสิทธิภาพ (SwiftShader): ${(s1.scenes ?? []).join(' · ')} · ความละเอียดอัตโนมัติ pixel ratio ${+(+s2.pr0).toFixed(2)} → ${+(+s2.pr1).toFixed(2)} · วางแผนเดินทาง: เดิน ~${Math.round((s3.opts?.walk ?? 0) / 60)} นาที vs รถเมล์ ~${Math.round((s3.opts?.plans?.[0]?.total ?? 0) / 60)} นาที · ลูกค้าตลาด ${s4.spawned} คน (เห็นเดินในตลาด ${s4.seenInside} คน, พร้อมกันสูงสุด ${s4.maxInsideAtOnce}, เดินออกแล้ว ${s4.walkedBackOut})\n`;
}
t += `\n> SwiftShader (ไม่มี GPU) — FPS ไม่ใช่ค่าบนอุปกรณ์จริง; FPS ในตารางนี้คือค่าจริงของเครื่องทดสอบที่ไม่มี GPU จึงต่ำมาก (ประมาณ 2–20 FPS) — ใช้ยืนยันว่าเครื่องมือทำงาน ไม่ใช่ค่าบนมือถือ/iPad จริง\n`;
const rp = process.env.DOC5 || 'docs/PHASE5_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS5-->[\s\S]*<!--\/RESULTS5-->/, '<!--RESULTS5-->\n' + t + '<!--/RESULTS5-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 5[\s\S]*?(?=\n# ผลทดสอบ Phase 6|$)/, '') + '\n# ผลทดสอบ Phase 5\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p5-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
