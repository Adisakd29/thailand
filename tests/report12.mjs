// ตารางผลทดสอบ Phase 12 จาก <dir>/*-phase12.json → docs/PHASE12_REPORT.md (<!--RESULTS12-->) และต่อท้าย TEST_RESULTS.md
import fs from 'node:fs';
const dir = process.argv[2] || 'test-output';
const modes = [['desktop', 'คอม 1280×800'], ['mobile', 'มือถือ Pixel 7 (สัมผัส)'], ['ipad', 'iPad Pro 11 แนวนอน (สัมผัส)']];
const R = Object.fromEntries(modes.filter(([m]) => fs.existsSync(`${dir}/${m}-phase12.json`)).map(([m]) => [m, JSON.parse(fs.readFileSync(`${dir}/${m}-phase12.json`, 'utf8')).results]));
const on = modes.filter(([m]) => R[m]); const ids = [...new Set(Object.values(R).flatMap(r => r.map(x => x.id)))];
let t = `ทดสอบด้วย \`tests/phase12.mjs\` — กดปุ่มจริงในย่านปากน้ำเพื่อเข้าชั้นจังหวัด, ขับเองด้วยคีย์ W / ปุ่ม ▲ บนจอ, ค้นหาและเลือกจุดหมายบนแผนที่ด้วยการพิมพ์/แตะ, ขับอัตโนมัติจริงตามกราฟถนน (เร่งเวลาจำลอง ×60 ระหว่างทาง), แตะแผนที่, และกดเลือกย่านเดินได้\n\n`;
t += `| ข้อ | การทดสอบ | ${on.map(([, n]) => n).join(' | ')} |\n|---|---|${on.map(() => '---').join('|')}|\n`;
for (const id of ids) { const name = Object.values(R).map(r => r.find(x => x.id === id)).find(Boolean).name; t += `| ${id} | ${name} | ${on.map(([m]) => { const x = R[m].find(y => y.id === id); return x ? (x.ok ? '✅' : '❌') : '—'; }).join(' | ')} |\n`; }
t += `| | **รวม** | ${on.map(([m]) => `**${R[m].filter(x => x.ok).length}/${R[m].length}**`).join(' | ')} |\n\n**ตัวเลขจากการทดสอบ**\n\n`;
const get = (m, id) => R[m]?.find(x => x.id === id) ?? {};
for (const [m, n] of on) {
  const v1 = get(m, 'V1'), v2 = get(m, 'V2'), v3 = get(m, 'V3'), v4 = get(m, 'V4'), v5 = get(m, 'V5');
  t += `- ${n}: อาคาร ${v1.stats?.buildings} หลัง (มีความสูงใน OSM ${v1.stats?.buildingsWithOsmHeight}) · ถนนเชื่อมกัน ${(100 * (v1.mainShare ?? 0)).toFixed(1)} % · เข้าชั้นจังหวัดห่างจากตำแหน่งในย่าน ${v2.distFromAreaPosM} ม. · ขับเอง ${v3.moved} ม. ${v3.kmh} กม./ชม. บน${v3.road} · เส้นทางไปวัดบางพลีใหญ่ใน ${((v4.route?.remaining ?? 0) / 1000).toFixed(1)} กม. → ขับได้ ${v5.odoKm} กม. ผ่าน ${(v5.districtsPassed ?? []).join(' → ')} ถึงห่างวัด ${v5.distToTempleM} ม. (โหลดไทล์ ${v5.tilesBuilt}, พลาด ${v5.failed})\n`;
}
const rp = process.env.DOC12 || 'docs/PHASE12_REPORT.md'; let r = fs.readFileSync(rp, 'utf8'); r = r.replace(/<!--RESULTS12-->[\s\S]*<!--\/RESULTS12-->/, '<!--RESULTS12-->\n' + t + '<!--/RESULTS12-->'); fs.writeFileSync(rp, r);
let tr = fs.existsSync('TEST_RESULTS.md') ? fs.readFileSync('TEST_RESULTS.md', 'utf8') : '';
tr = tr.replace(/\n# ผลทดสอบ Phase 12[\s\S]*?(?=\n# ผลทดสอบ Phase 13|$)/, '') + '\n# ผลทดสอบ Phase 12\n\n' + t + `\nภาพหน้าจอ: \`${dir}/<mode>-p12-*.png\`\n`; fs.writeFileSync('TEST_RESULTS.md', tr);
console.log(t);
