// สร้างตารางผลทดสอบ Phase 2 จาก <dir>/*-phase2.json → แทรกใน docs/PHASE2_REPORT.md และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase2.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase2.json`, 'utf8')).results]));
const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
const on = modes.filter(([m]) => R[m]);
let t = `ทดสอบด้วย \`tests/phase2.mjs\` (Playwright + Google Chrome) อินพุตจริง: คีย์บอร์ด W/A/S/D/F (คอม) หรือแตะปุ่มคำสั่งและลากจอยสติ๊กเสมือนด้วย CDP touch (มือถือ/iPad)\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) {
  const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name;
  t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`;
}
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const p2 = get(m, 'P2'), p3 = get(m, 'P3'), p4 = get(m, 'P4b'), p6 = get(m, 'P6'), p7 = get(m, 'P7'), p8 = get(m, 'P8'), p9 = get(m, 'P9'), p11 = get(m, 'P11');
  t += `- ${n}: รถ AI: เฟรมที่จอดรอไฟแดง ${p2.stopsForRed ?? "-"} · ข้ามเส้นหยุดตอนไฟแดง ${p2.crossRed ?? "-"} ครั้ง · คนรอไฟคนข้าม (เฟรมที่รอ) ${p3.during?.waits ?? '-'} · ขึ้นชานชาลา: ความสูงเปลี่ยนสูงสุดต่อเฟรมภาพ ${p4.maxDyPerFrame ?? "-"} ม. (เร่งเวลา 4× ≈ 0.4 วินาทีจำลองต่อเฟรม — ไม่มีการกระโดดข้ามชั้น) ที่ความสูง ${p4.y ?? '-'} ม.` +
    ` · วินฯ ระยะ ${Math.round(p6.ride?.len ?? 0)} ม. ค่าโดยสาร ฿${p6.ride?.fare ?? '-'} · ขี่มอเตอร์ไซค์ ${p7.moved ?? '-'} ม. (ชนขอบ ${p7.stats?.wallHits ?? '-'} ครั้ง) · ฝ่าไฟแดงที่ตรวจพบ ${JSON.stringify(p8.redLights)} · ผิดฝั่ง ${JSON.stringify(p8.wrongSide)} · รถ AI หยุดห่างรถผู้เล่น ${p9.col?.gap ?? '-'} ม. · ชนรถ ${JSON.stringify(p9.carHits)}` +
    ` · ระหว่างขับ: CPU (JS) เฉลี่ย ${p11.cpuMsAvg?.toFixed(1)} ms สูงสุด ${p11.cpuMsMax?.toFixed(1)} ms · draw calls ${p11.calls} · สามเหลี่ยม ${Math.round((p11.tris ?? 0) / 1000)}k\n`;
}
t += `\n> เครื่องทดสอบไม่มี GPU (SwiftShader) — FPS ไม่ใช่ค่าบนอุปกรณ์จริง และช่วงขับ/เดินไกลใช้ \`setTimeScale(2–6)\` เร่งเวลาจำลอง (อินพุตยังเป็นปุ่ม/จอยจริง)\n`;
const rp = process.env.DOC2 || 'docs/PHASE2_REPORT.md'; let r = fs.readFileSync(rp, 'utf8');
r = r.replace(/<!--RESULTS2-->[\s\S]*<!--\/RESULTS2-->/, '<!--RESULTS2-->\n' + t + '<!--/RESULTS2-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 2[\s\S]*?(?=\n# ผลทดสอบ Phase 3|$)/, '') + '\n# ผลทดสอบ Phase 2\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p2-*.png\`\n`;
fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
