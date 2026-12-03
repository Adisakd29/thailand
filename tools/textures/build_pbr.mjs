// ดาวน์โหลดเท็กซ์เจอร์ PBR (CC0) จาก Poly Haven แล้วบีบอัดเป็น KTX2 (Basis Universal ETC1S + mipmaps)
// node tools/textures/build_pbr.mjs  ->  public/textures/pbr/<key>_<map>_<1k|2k>.ktx2 + manifest.json
// แผนที่: diff (Base Color, sRGB), nor (Normal, OpenGL), arm (AO / Roughness / Metallic ใน R / G / B)
// License: CC0 1.0 (Poly Haven) — ใช้ได้ทุกกรณีโดยไม่ต้องขออนุญาต · แหล่งที่มาเก็บไว้ใน manifest.json
import { encodeToKTX2 } from 'ktx2-encoder';
import sharp from 'sharp';
import fs from 'node:fs';

const SETS = [
  // key, Poly Haven id, what it is used for in the game
  ['asphalt', 'asphalt_02', 'ถนนลาดยาง'],
  ['concrete_road', 'concrete_floor_02', 'ซอยคอนกรีต / ลานคอนกรีต'],
  ['pavement', 'checkered_pavement_tiles', 'ทางเท้าปูกระเบื้อง'],
  ['concrete', 'brushed_concrete', 'ขอบทาง เสา คอนกรีต'],
  ['grass', 'leafy_grass', 'สนามหญ้า เกาะกลาง'],
  ['roof_metal', 'corrugated_iron', 'หลังคาสังกะสี/เมทัลชีท'],
  ['plaster', 'painted_plaster_wall', 'ผนังปูนฉาบทาสี (รายละเอียดผิว)'],
];
const MAPS = [['diff', 'Diffuse'], ['nor', 'nor_gl'], ['arm', 'arm']];
const RES = ['1k', '2k'];
const out = 'public/textures/pbr'; fs.mkdirSync(out, { recursive: true });
const decode = async b => { const { data, info } = await sharp(Buffer.from(b)).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { width: info.width, height: info.height, data: new Uint8Array(data) }; };
const manifest = { source: 'Poly Haven (https://polyhaven.com)', license: 'CC0 1.0 Universal (public domain)', format: 'KTX2 / Basis Universal ETC1S with mipmaps', sets: {} };
for (const [key, id, use] of SETS) {
  const info = await fetch(`https://api.polyhaven.com/info/${id}`).then(r => r.json());
  const files = await fetch(`https://api.polyhaven.com/files/${id}`).then(r => r.json());
  const entry = { id, name: info.name, url: `https://polyhaven.com/a/${id}`, authors: Object.keys(info.authors ?? {}), sizeM: (info.dimensions?.[0] ?? 2000) / 1000, use, files: {} };
  for (const [m, src] of MAPS) for (const r of RES) {
    const fn = `${out}/${key}_${m}_${r}.ktx2`;
    if (!fs.existsSync(fn)) {
      const url = files[src][r].jpg?.url ?? files[src][r].png.url;
      const img = new Uint8Array(await fetch(url).then(x => x.arrayBuffer()));
      const ktx = await encodeToKTX2(img, {
        isUASTC: false, generateMipmap: true, qualityLevel: m === 'diff' ? 160 : 200, compressionLevel: 2,
        isSetKTX2SRGBTransferFunc: m === 'diff', isNormalMap: m === 'nor', imageDecoder: decode,
      });
      fs.writeFileSync(fn, ktx);
    }
    entry.files[`${m}_${r}`] = { file: fn.replace('public/', ''), bytes: fs.statSync(fn).size };
    console.log(key, m, r, fs.statSync(fn).size);
  }
  manifest.sets[key] = entry;
}
fs.writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 1));
