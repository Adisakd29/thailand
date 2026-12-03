// ทดสอบประสิทธิภาพบนเครื่องจริง: เดินผ่านจุดที่หนักที่สุด 4 จุด วัดเวลาเฟรมจริง (requestAnimationFrame) แล้วสรุปผลให้คัดลอกส่งต่อได้
import type * as THREE from 'three';

export interface BenchScene { id: string; name: string; x: number; z: number; y: number; cam: 'iso' | 'third'; inside?: string }
export interface BenchSceneResult { id: string; name: string; fps: number; p95ms: number; worstMs: number; calls: number; tris: number; frames: number }
export interface BenchResult {
  when: string; ua: string; screen: string; dpr: number; renderer: string; cores: number | null; memoryGB: number | null; touch: boolean;
  quality: string; pixelRatio: number; target: number; scenes: BenchSceneResult[]; fps: number; p95ms: number; verdict: string; suggestion: string;
}

export function gpuName(r: THREE.WebGLRenderer) {
  try {
    const gl = r.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  } catch { return 'unknown'; }
}

/** เก็บเวลาเฟรมจริงระหว่างช่วงวัด (ไม่ใช่เวลาจำลอง) */
export class FrameMeter {
  private last = 0; samples: number[] = []; on = false;
  start() { this.samples = []; this.last = 0; this.on = true; }
  tick(now: number) { if (!this.on) return; if (this.last) this.samples.push(now - this.last); this.last = now; }
  stop() {
    this.on = false; const a = [...this.samples].sort((x, y) => x - y); const n = a.length || 1;
    const avg = a.reduce((s, v) => s + v, 0) / n;
    return { fps: 1000 / Math.max(1e-3, avg), p95: a[Math.floor(n * 0.95)] ?? 0, worst: a[n - 1] ?? 0, frames: a.length };
  }
}

export function verdictOf(fps: number, p95: number, target: number) {
  if (fps >= target * 0.95 && p95 < 1000 / target * 1.6) return { verdict: `ผ่านเป้า ${target} FPS`, ok: true };
  if (fps >= target * 0.75) return { verdict: `ใกล้เป้า ${target} FPS (เฉลี่ย ${fps.toFixed(0)})`, ok: false };
  return { verdict: `ต่ำกว่าเป้า ${target} FPS (เฉลี่ย ${fps.toFixed(0)})`, ok: false };
}

export function formatBench(r: BenchResult) {
  const lines = [
    `ปลาทูเดินเที่ยว — ผลทดสอบประสิทธิภาพ ${r.when}`,
    `อุปกรณ์: ${r.ua}`, `จอ ${r.screen} · DPR ${r.dpr} · GPU: ${r.renderer} · CPU ${r.cores ?? '?'} คอร์ · RAM ${r.memoryGB ?? '?'} GB · ${r.touch ? 'จอสัมผัส' : 'เมาส์/คีย์บอร์ด'}`,
    `คุณภาพ: ${r.quality} · pixel ratio ที่ใช้ ${r.pixelRatio.toFixed(2)} · เป้า ${r.target} FPS`,
    ...r.scenes.map(s => `- ${s.name}: ${s.fps.toFixed(1)} FPS · p95 ${s.p95ms.toFixed(1)} ms · แย่สุด ${s.worstMs.toFixed(0)} ms · draw ${s.calls} · tris ${Math.round(s.tris / 1000)}k · ${s.frames} เฟรม`),
    `รวม: ${r.fps.toFixed(1)} FPS · p95 ${r.p95ms.toFixed(1)} ms → ${r.verdict}`, `คำแนะนำ: ${r.suggestion}`,
  ];
  return lines.join('\n');
}
