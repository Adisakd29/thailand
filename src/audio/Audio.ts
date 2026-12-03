// เสียงสังเคราะห์ด้วย Web Audio (ไม่ใช้ไฟล์เสียงภายนอก): บรรยากาศถนน/ในอาคาร, ฝน, เสียงก้าวเดิน, กระดิ่งประตู, ลิฟต์
export class Audio {
  ctx: AudioContext | null = null; master: GainNode | null = null;
  private amb: { src: AudioBufferSourceNode; filt: BiquadFilterNode; gain: GainNode } | null = null;
  private rainN: { gain: GainNode } | null = null;
  enabled = true; volume = 0.6;
  start() {
    if (this.ctx || !this.enabled) return;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC(); this.master = this.ctx.createGain(); this.master.gain.value = this.volume; this.master.connect(this.ctx.destination);
      const noise = (brown: boolean) => {
        const b = this.ctx!.createBuffer(1, this.ctx!.sampleRate * 2, this.ctx!.sampleRate); const d = b.getChannelData(0); let last = 0;
        for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
        const s = this.ctx!.createBufferSource(); s.buffer = b; s.loop = true; return s;
      };
      const src = noise(true); const filt = this.ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 900;
      const gain = this.ctx.createGain(); gain.gain.value = 0.25; src.connect(filt).connect(gain).connect(this.master); src.start(); this.amb = { src, filt, gain };
      const r = noise(false); const bp = this.ctx.createBiquadFilter(); bp.type = 'highpass'; bp.frequency.value = 2500;
      const rg = this.ctx.createGain(); rg.gain.value = 0; r.connect(bp).connect(rg).connect(this.master); r.start(); this.rainN = { gain: rg };
    } catch { this.ctx = null; }
  }
  setEnabled(on: boolean) { this.enabled = on; if (this.master) this.master.gain.value = on ? this.volume : 0; if (on) this.start(); }
  update(indoor: boolean, rain: number, traffic: number) {
    if (!this.ctx || !this.amb) return;
    const t = this.ctx.currentTime;
    this.amb.filt.frequency.setTargetAtTime(indoor ? 260 : 700 + traffic * 60, t, 0.4);
    this.amb.gain.gain.setTargetAtTime(indoor ? 0.12 : 0.22 + Math.min(0.2, traffic * 0.02), t, 0.4);
    this.rainN!.gain.gain.setTargetAtTime(rain * (indoor ? 0.03 : 0.12), t, 0.5);
  }
  private tone(f: number, dur: number, type: OscillatorType = 'sine', vol = 0.15, at = 0) {
    if (!this.ctx || !this.master) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(); const t = this.ctx.currentTime + at;
    o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }
  chime() { this.tone(659, 0.5, 'sine', 0.12); this.tone(523, 0.7, 'sine', 0.12, 0.28); }
  ding() { this.tone(880, 0.6, 'triangle', 0.1); }
  click() { this.tone(1200, 0.05, 'square', 0.03); }
  cash() { this.tone(1046, 0.12, 'square', 0.05); this.tone(1318, 0.2, 'square', 0.05, 0.1); }
  step(surface: 'hard' | 'soft', vol = 1) {
    if (!this.ctx || !this.master) return;
    const b = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * 0.05), this.ctx.sampleRate); const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    const s = this.ctx.createBufferSource(); s.buffer = b; const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = surface === 'hard' ? 1800 : 700;
    const g = this.ctx.createGain(); g.gain.value = 0.08 * vol; s.connect(f).connect(g).connect(this.master); s.start();
  }
}
