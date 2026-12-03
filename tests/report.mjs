// สร้างตารางผลทดสอบจาก test-output/*-acceptance.json → TEST_RESULTS.md และแทรกใน docs/PHASE1_REPORT.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800 (เมาส์+คีย์บอร์ด)'], ['mobile', 'มือถือ Pixel 7 412×915 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน 1194×834 (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-acceptance.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-acceptance.json`, 'utf8')).results]));
const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/acceptance.mjs\` (Playwright + Google Chrome 153) ส่งอินพุตจริง: คีย์บอร์ด/เมาส์ หรือแตะ/ลากนิ้ว/หยิก (CDP touch) แล้วตรวจสถานะเกม\n\n`;
t += `| ข้อ | การทดสอบ | ${modes.filter(([m]) => R[m]).map(([, n]) => n).join(' | ')} |\n|---|---|${modes.filter(([m]) => R[m]).map(() => '---').join('|')}|\n`;
for (const id of ids) {
  const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name;
  t += `| ${id} | ${name} | ${modes.filter(([m]) => R[m]).map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`;
}
t += `| | **รวม** | ${modes.filter(([m]) => R[m]).map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n`;
t += `**ตัวเลขสำคัญจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of modes) {
  if (!R[m]) continue; const h = get(m, 'H1'), c4 = get(m, 'C4'), d4 = get(m, 'D4'), b4 = get(m, 'B4'), d5 = get(m, 'D5'), g1 = get(m, 'G1');
  t += `- ${n}: ${h.fps ? `FPS ${Math.round(h.fps)} (ซอฟต์แวร์เรนเดอร์)` : ''} · CPU ต่อเฟรม (JS) เฉลี่ย ${h.cpuMsAvg?.toFixed(1)} ms สูงสุด ${h.cpuMsMax?.toFixed(1)} ms · draw calls ${h.calls} · สามเหลี่ยม ${Math.round((h.tris ?? 0) / 1000)}k · JS heap ${h.heapMB} MB · ดาวน์โหลดตอนเปิด ${h.bootKB} KB / ทั้งการทดสอบ ${h.totalKB} KB` +
    ` · บันได: Δy สูงสุด/ก้าว ${c4.maxDyPerStep} ม. · ลงบันได 3→1: ${JSON.stringify(d4.levels)} · ดันผนัง: ออกนอกอาคาร ${b4.outsideFootprint}, ทะลุเฟอร์นิเจอร์ ${b4.insideFurniture}, หลุด navmesh ${b4.offNavmesh} · กล้องชนผนัง ${d5.collisions} ครั้ง (ระยะ ${d5.wantDist}→${d5.camDist} ม.)${g1.coverage ? ` · HUD บังจอ ${g1.coverage}` : ''}\n`;
}
t += `\n> **ข้อจำกัดของการวัดประสิทธิภาพ:** เครื่องทดสอบไม่มี GPU จึงใช้ SwiftShader (เรนเดอร์ด้วย CPU) — FPS ที่ได้ (10–20) **ไม่ใช่** ค่าบนอุปกรณ์จริง ตัวเลขที่ใช้เทียบได้คือเวลา CPU ฝั่ง JavaScript ต่อเฟรม (3–4 ms จากงบ 16.7 ms ที่ 60 FPS), จำนวน draw call และสามเหลี่ยม ต้องยืนยัน 60/30 FPS บนเครื่องจริงใน Phase ถัดไป\n` +
  `> ช่วงเดินไกลในการทดสอบใช้ \`setTimeScale(4–8)\` เร่งเวลาจำลอง (การเคลื่อนที่ยังคำนวณทีละ 50 ms) ตัวชี้วัด “ไม่วาร์ป/ไม่ตก” วัดต่อก้าวจำลอง\n`;
const title = process.env.TITLE || '# ผลทดสอบ Phase 1';
fs.writeFileSync('TEST_RESULTS.md', title + '\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-*.png\`\n`);
const rp = process.env.DOC || 'docs/PHASE1_REPORT.md'; let r = fs.readFileSync(rp, 'utf8');
r = r.replace(/RESULTS_TABLE|<!--RESULTS-->[\s\S]*<!--\/RESULTS-->/, '<!--RESULTS-->\n' + t + '<!--/RESULTS-->'); fs.writeFileSync(rp, r);
console.log(t);
