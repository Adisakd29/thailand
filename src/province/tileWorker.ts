// Web Worker: ดาวน์โหลดไทล์ + สร้างเรขาคณิตนอกเธรดหลัก (เธรดหลักแค่สร้าง BufferGeometry จาก typed arrays)
import { meshTile, type TileData } from './tileMesher';
self.onmessage = async (e: MessageEvent<{ k: string; url: string }>) => {
  const { k, url } = e.data;
  try {
    const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json() as TileData;
    const t0 = performance.now(); const { bufs, tris } = meshTile(d); const ms = performance.now() - t0;
    const tr: Transferable[] = []; for (const b of bufs) tr.push(b.pos.buffer, b.nor.buffer, b.uv.buffer, b.col.buffer, b.idx.buffer);
    (self as unknown as Worker).postMessage({ k, bufs, tris, ms }, tr);
  } catch (err) { (self as unknown as Worker).postMessage({ k, error: String(err) }); }
};
