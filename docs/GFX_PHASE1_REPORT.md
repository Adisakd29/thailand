# รายงานกราฟิก Phase G1–G3: ตรวจระบบเดิม + วัดค่าตั้งต้น + Vertical slice ปากน้ำ (การเรนเดอร์ แสง วัสดุ PBR)

> ขอบเขตรอบนี้ตามแผน 9 ระยะใน spec “AAA Photorealistic Graphics Overhaul”: **ระยะ 1 (Audit + baseline)** ครบ และ **ระยะ 2–3 (vertical slice ปากน้ำ: rendering / lighting / materials / textures)** ทำส่วนหลักแล้ว
> ระยะ 4–9 (โมเดลใหม่ทั้งชุด, NPC/รถ/แอนิเมชันโครงกระดูก, Photo Mode, การขยายพื้นที่) **ยังไม่ได้ทำ** — รายละเอียดอยู่ในหัวข้อ “ยังไม่ได้ทำ” ด้านล่าง ไม่มีการอ้างว่าเสร็จ

## 1. ผลตรวจระบบเดิม (ก่อนแก้)

| ส่วน | สภาพเดิม |
|---|---|
| Renderer | Three.js r187 `WebGLRenderer` (WebGL2), MSAA ของ canvas บนคอม, ACES Filmic exposure 0.92, output sRGB |
| แสง | HemisphereLight + DirectionalLight (เงา PCF 2048 บน “สูง”), ไม่มี environment map (`scene.environment` ว่าง) |
| ท้องฟ้า | พื้นหลังเป็นภาพไล่สี canvas 4×256 px + Fog แบบเส้นตรง |
| วัสดุ | `MeshStandardMaterial` + เท็กซ์เจอร์วาดด้วย canvas ในเกม (ถนน ทางเท้า หญ้า หลังคา ผนังแบบ atlas ต่อช่องอาคาร) — มีแค่ BaseColor ไม่มี Normal/Roughness/AO map; parking, median, concrete เป็นสีเรียบ |
| น้ำ | ShaderMaterial สีเขียวอมฟ้า (0x4f6f68/0x7d9a86) ไม่มีการสะท้อนท้องฟ้า |
| Post-processing | ไม่มีเลย |
| ฝน | เส้น LineSegments ตกลงมา ถนนไม่เปียก |
| ตั้งค่า | “คุณภาพ” 3 ระดับ (ต่ำ/กลาง/สูง: dpr, เงา, จำนวน NPC/รถ, รัศมีโหลด chunk) + ปรับความละเอียดอัตโนมัติ |
| โมเดล | อาคาร extrude จาก footprint OSM + ผนังแบบ atlas, ต้นไม้ instanced 3 แบบ (low-poly), รถ/คน เป็นโมเดล Blender ของโปรเจกต์ |

### ประเมิน WebGPU กับ WebGL2
คงใช้ **WebGL2** ในรอบนี้ เหตุผล: (1) shader ที่แทรกด้วย `onBeforeCompile` (ถนนเปียก/แอ่งน้ำ, น้ำ PBR, ตัวละคร) และ `EffectComposer` ใช้กับ `WebGPURenderer` ไม่ได้ ต้องย้ายเป็น TSL ทั้งหมด (2) WebGPU บน iOS Safari เพิ่งมีใน iOS 26 และอุปกรณ์ Android ระดับกลางยังมีปัญหาไดรเวอร์ (3) ในสภาพแวดล้อมทดสอบนี้ไม่มี GPU จริง จึงวัดผลการย้ายไม่ได้ — แผน: แยก WebGPU เป็นโหมดทดลองในระยะ 8 หลังย้าย shader เป็น TSL

## 2. สิ่งที่ทำ (ทำงานจริงและทดสอบแล้ว)

**ไฟล์ใหม่ / แก้ไข**
- `src/gfx/Graphics.ts` (ใหม่) — preset, `PostFX`, `PhysicalSky`, `PbrLibrary`, `Wetness`, Auto Detect
- `src/world/Materials.ts` — `applyPbr()` / คืนค่าเดิม, shader ถนนเปียก+แอ่งน้ำ, น้ำแบบ PBR
- `src/world/ChunkBuilder.ts` — ความหนาแน่นต้นไม้ (instanced count), สลับวัสดุน้ำ
- `src/world/Environment.ts` — `skyDir` ทิศดวงอาทิตย์จริง (ใต้ขอบฟ้าได้) สำหรับท้องฟ้า
- `src/main.ts` — pipeline กราฟิก, `applyGfx()` (ทุกตัวเลือกมีผลทันที), FPS limit, test API `gfx()/setGfx()/openGraphics()`, นับ draw call ต่อเฟรมรวมทุก pass
- `src/ui/Hud.ts` — หน้า “🎨 ตั้งค่ากราฟิก” (แทนตัวเลือก “คุณภาพ” เดิม; เซฟเก่าย้ายค่าให้อัตโนมัติ)
- `tools/textures/build_pbr.mjs` (ใหม่) — ดาวน์โหลดชุด PBR CC0 จาก Poly Haven → KTX2 (Basis ETC1S + mipmaps) + `manifest.json`
- `public/textures/pbr/*` (ใหม่ 42 ไฟล์ + manifest, 19 MB), `public/basis/*` (ตัวถอดรหัส Basis จาก three)
- `tests/gfxbench.mjs`, `tests/gfx1.mjs`, `tests/reportgfx.mjs` (ใหม่)

**การเรนเดอร์**
- HDR: ฉากเรนเดอร์ลง render target แบบ half-float แล้ว tone map ครั้งเดียว (ACES Filmic) ใน `OutputPass`, linear workflow, output sRGB
- **Physically based sky** (Preetham/`Sky` ของ three r187 ที่มีเมฆ procedural) — ความขุ่น (turbidity), Rayleigh/Mie และปริมาณเมฆผูกกับสภาพอากาศ; ดวงอาทิตย์ตามเวลาในเกม รวมช่วงใต้ขอบฟ้า
- **IBL**: อบ environment map ด้วย `PMREMGenerator` จากท้องฟ้าเดียวกัน (อบใหม่เมื่อดวงอาทิตย์ขยับ > 0.6° หรือเมฆเปลี่ยน, สูงสุดทุก 0.5 วินาที) — ตัดจานดวงอาทิตย์ออก (มีแสง directional แล้ว), ใส่พื้นสะท้อนแสงต่ำใต้ขอบฟ้า และจำกัดความสว่างแสงรอบดวงอาทิตย์ เพื่อไม่ให้แสงนับซ้ำ
- **Post-processing**: GTAO (ambient occlusion), clamp ค่า HDR เกินก่อน bloom (กัน sun glint/firefly), Bloom แบบเบา (threshold ปรับตามกลางวัน/กลางคืน: กลางวันเรืองเฉพาะสิ่งที่สว่างกว่าปูนขาวโดนแดด), SMAA หรือ FXAA
- เงา: ขนาด shadow map 1024/2048/4096 + ขอบนุ่ม (PCF radius)

**วัสดุ PBR (ใกล้ผู้เล่นไม่ใช่สีเรียบอีกต่อไปบน Medium ขึ้นไป)**
- 7 ชุด BaseColor + Normal + ARM (AO/Roughness/Metallic) ขนาด 1K/2K ตามระดับ ขนาดจริงต่อแผ่น (UV เป็นเมตร) จาก manifest: ถนนลาดยาง, ซอยคอนกรีต/ลานจอด, ทางเท้า (ย้อมสีกระเบื้องโทนส้มอมชมพูแบบทางเท้าไทย), คอนกรีต (ขอบทาง เกาะกลาง), หญ้า, หลังคาสังกะสี, ผนังปูนฉาบ (ใช้เฉพาะ Normal+ARM ทับ atlas หน้าต่างเดิม เพื่อคงหน้าตาอาคารแต่ละหลัง)
- บีบอัด KTX2 ETC1S → GPU format อัตโนมัติ (BC7/ASTC/ETC2); บน software renderer ใช้ RGBA8 เพราะวัดแล้ว BC7 ใน llvmpipe ช้ากว่า **7 เท่า** (1.78 s เทียบ 0.27 s ต่อเฟรม); หลังส่งขึ้น GPU แล้วลบสำเนาใน JS heap
- ไม่มีไฟล์ Height/Emissive ในชุดนี้ (Poly Haven มี displacement แต่ยังไม่ได้ใช้ parallax) — ระบุไว้ในงานค้าง

**สภาพอากาศ: ถนนเปียก** (ตัวเลือก “เต็ม”)
- ความเปียก 0..1 เพิ่มขณะฝนตก และ**ค่อย ๆ แห้ง** (~40 นาทีในเกมจากเปียกโชกถึงแห้ง)
- shader บนถนน/ทางเท้า/ลาน/ขอบทาง: สีเข้มขึ้น, roughness ลดลง (สะท้อนท้องฟ้า/ไฟ), แอ่งน้ำตาม noise mask ในพิกัดโลก — ในแอ่ง roughness 0.04 และ normal เรียบ

**น้ำ (แม่น้ำเจ้าพระยา/คลอง)**
- `MeshStandardMaterial` สีน้ำตาลอมเขียวขุ่น (ไม่ใช่ฟ้าเขตร้อน), Fresnel/สะท้อนท้องฟ้าจาก IBL (ลดเหลือ 0.55 เพราะน้ำขุ่น), normal map ระลอกคลื่น 2 ชั้นเลื่อนต่างทิศ/ต่างสเกลในพิกัดโลก, แสงแดดระยิบบนผิวน้ำ — ยังไม่มี refraction/ชายฝั่ง/คลื่นเรือ

**ตั้งค่ากราฟิก** (เมนู ⚙️ ตั้งค่า → 🎨 ตั้งค่ากราฟิก; เซฟพร้อมเกม; `?gfx=<preset>` สำหรับทดสอบ)

| ตัวเลือก | ผลจริง | Low | Medium | High | Ultra | Cinematic |
|---|---|---|---|---|---|---|
| ระดับ | Auto Detect: software renderer → Low; มือถือ → Low, แท็บเล็ต → Medium; GPU ในตัวคอม (Intel/Mali/Adreno…) หรือ ≤ 4 คอร์ → Medium; อื่น ๆ → High | | | | | |
| ความละเอียดการเรนเดอร์ | pixel ratio (ไม่เกินจอ) + ปรับอัตโนมัติเดิมยังทำงาน | 100 % | 125 % | 150 % | 200 % | 200 % |
| เท็กซ์เจอร์ | basic / PBR 1K / 2K | basic | 1K | 2K | 2K | 2K |
| เงา | ขนาด shadow map / ขอบนุ่ม | ปิด | 1024 | 2048 นุ่ม | 4096 นุ่ม | 4096 นุ่ม |
| Anti-aliasing | ปิด / FXAA / SMAA | ปิด | FXAA | SMAA | SMAA | SMAA |
| Ambient Occlusion | GTAO | ปิด | ปิด | เปิด | เปิด | เปิด |
| Bloom | | ปิด | ปิด | เปิด | เปิด | เปิด |
| ท้องฟ้า | ไล่สี / physically based | ไล่สี | physical | physical | physical | physical |
| แสงสะท้อน | IBL จากท้องฟ้า + น้ำ PBR | ปิด | เปิด | เปิด | เปิด | เปิด |
| ระยะมองเห็น | รัศมีโหลด chunk + fog + far plane | 130 ม. | 160 ม. | 190 ม. | 240 ม. | 280 ม. |
| ความหนาแน่นต้นไม้ | สัดส่วน instance ที่วาด (คงที่ตามตำแหน่ง) | 50 % | 80 % | 100 % | 100 % | 100 % |
| คนเดินถนน / รถ | จำนวนสูงสุด | 6/5 | 12/9 | 18/14 | 26/20 | 26/20 |
| สภาพอากาศ | เม็ดฝน / เต็ม (ถนนเปียก แอ่งน้ำ ค่อย ๆ แห้ง) | เม็ดฝน | เต็ม | เต็ม | เต็ม | เต็ม |
| จำกัด FPS | ข้ามเฟรมของจอ | 30 | 60 | 60 | ไม่จำกัด | 30 |

ไม่มีปุ่ม Motion Blur, SSR, Cascaded Shadow Maps, DoF, Volumetric light, Lens flare, Texture 4K — **เพราะยังไม่ได้ทำ** (หน้าตั้งค่าเขียนไว้ชัดเจน) ตาม spec ข้อ “ห้ามสร้างปุ่มที่ไม่มีผลจริง”

## 3. Asset และสัญญาอนุญาต

ไม่มี asset จากเกมเชิงพาณิชย์ ไม่ใช้ Google Street View; เท็กซ์เจอร์ทั้งหมดเป็น **CC0 1.0 (public domain) จาก Poly Haven** (ข้อมูลเดียวกันอยู่ใน `public/textures/pbr/manifest.json`)

| ใช้กับ | Asset | ผู้สร้าง | ขนาดจริง/แผ่น | URL |
|---|---|---|---|---|
| ถนนลาดยาง | Asphalt 02 | Rob Tuytel | 3 ม. | https://polyhaven.com/a/asphalt_02 |
| ซอย/ลานคอนกรีต/ที่จอดรถ | Concrete Floor 02 | Rob Tuytel | 2 ม. | https://polyhaven.com/a/concrete_floor_02 |
| ทางเท้าปูกระเบื้อง | Checkered Pavement Tiles | Amal Kumar | 2 ม. | https://polyhaven.com/a/checkered_pavement_tiles |
| ขอบทาง เกาะกลาง คอนกรีต | Brushed Concrete | Dario Barresi, Dimitrios Savva | 2.5 ม. | https://polyhaven.com/a/brushed_concrete |
| หญ้า | Leafy Grass | Charlotte Baglioni | 2 ม. | https://polyhaven.com/a/leafy_grass |
| หลังคาสังกะสี | Corrugated Iron | Jenelle van Heerden, Dimitrios Savva | 1.12 ม. | https://polyhaven.com/a/corrugated_iron |
| ผนังปูนฉาบ (normal+ARM) | Painted Plaster Wall | Amal Kumar | 2 ม. | https://polyhaven.com/a/painted_plaster_wall |

ท้องฟ้า (`Sky`), GTAO, SMAA/FXAA, Bloom, KTX2Loader/Basis transcoder มาจาก three.js (MIT) · normal map ระลอกน้ำและ mask แอ่งน้ำสร้างด้วยโค้ดในเกม · ข้อมูลแผนที่ © OpenStreetMap contributors (ODbL) — พิกัดและตำแหน่งอาคาร/สถานที่ **ไม่ได้เปลี่ยน**

## 4. ผลวัดประสิทธิภาพ ก่อน/หลัง (มุมกล้องเดียวกัน)

**ฮาร์ดแวร์ที่วัด (ต้องอ่านก่อนดูตัวเลข):** เครื่องคลาวด์ Intel Xeon 2.3 GHz 2 คอร์, RAM 7 GB, **ไม่มี GPU** — Chrome 153 เรนเดอร์ WebGL ด้วยซอฟต์แวร์ (ANGLE → Vulkan → Mesa **llvmpipe**) ดังนั้น
- เวลาต่อเฟรมเป็นของ CPU ทั้งหมด ใช้ได้เฉพาะ **เปรียบเทียบสัดส่วน** ระหว่างก่อน/หลัง/ระดับต่าง ๆ — **ไม่ใช่** FPS บนการ์ดจอจริง
- เป้าหมาย spec “60 FPS บน GPU ดี / 30 FPS บนเครื่องกลาง” **ยังพิสูจน์ไม่ได้ในสภาพแวดล้อมนี้** ต้องวัดบนเครื่องจริงด้วย ⚙️ → “ทดสอบประสิทธิภาพเครื่องนี้” (มีอยู่แล้วในเกม บันทึกชื่อ GPU ด้วย)
- draw calls / สามเหลี่ยม / จำนวนเท็กซ์เจอร์ ไม่ขึ้นกับ GPU จึงเทียบได้ตรง; รุ่นใหม่นับ **ทุก pass ต่อเฟรม** (shadow + scene + GTAO normal pass + post) ส่วนรุ่นเดิมนับ scene+shadow — รุ่นเดิม “สูง” เทียบได้กับ “หลัง · medium/high” ในส่วน scene+shadow
- JS heap บน High/Ultra สูงเพราะ software renderer ได้เท็กซ์เจอร์ RGBA8 (ไม่บีบอัด); บน GPU จริงเป็น BC7/ASTC/ETC2 เล็กกว่า 4–8 เท่า และสำเนา CPU ถูกลบหลังอัปโหลด

ภาพเทียบ: `docs/gfx/compare-<street|sukhumvit|river|night|rain>.jpg` (ซ้าย = เดิม, ขวา = High), ทุกระดับในมุมเดียว: `docs/gfx/presets-street.jpg`, ภาพเดี่ยว: `docs/gfx/{before,after-<preset>}-<device>-<view>.jpg`

<!--BENCH-->

**คอม 1280×720** — เวลาต่อเฟรม (มัธยฐาน / p95, ms) · draw calls · สามเหลี่ยม · เท็กซ์เจอร์บน GPU · JS heap (MB)

| รุ่น/ระดับ | มุม | เฟรม มัธยฐาน | p95 | ≈FPS | draw calls | สามเหลี่ยม | textures | heap MB |
|---|---|---|---|---|---|---|---|---|
| ก่อน (เดิม) | street | 333.3 | 450 | 3.0 | 259 | 223,007 | 35 | 39.4 |
| ก่อน (เดิม) | sukhumvit | 283.4 | 316.7 | 3.5 | 244 | 250,724 | 38 | 66.7 |
| ก่อน (เดิม) | river | 116.7 | 150 | 8.6 | 76 | 161,931 | 56 | 74.6 |
| ก่อน (เดิม) | night | 316.6 | 316.7 | 3.2 | 250 | 224,844 | 70 | 44.1 |
| ก่อน (เดิม) | rain | 350 | 400 | 2.9 | 230 | 223,117 | 77 | 37.6 |
| หลัง · low | street | 250 | 316.6 | 4.0 | 138 | 94,771 | 23 | 27.2 |
| หลัง · low | sukhumvit | 200 | 233.3 | 5.0 | 116 | 107,370 | 28 | 42.7 |
| หลัง · low | river | 83.3 | 100.1 | 12.0 | 24 | 27,668 | 31 | 46.3 |
| หลัง · low | night | 233.4 | 266.7 | 4.3 | 140 | 104,261 | 38 | 37.5 |
| หลัง · low | rain | 283.3 | 350 | 3.5 | 141 | 104,261 | 38 | 50.5 |
| หลัง · medium | street | 516.6 | 783.4 | 1.9 | 263 | 212,364 | 61 | 170.6 |
| หลัง · medium | sukhumvit | 416.7 | 449.9 | 2.4 | 247 | 241,629 | 62 | 41.2 |
| หลัง · medium | river | 266.7 | 966.7 | 3.7 | 60 | 91,736 | 69 | 32.9 |
| หลัง · medium | night | 416.5 | 466.7 | 2.4 | 218 | 191,964 | 81 | 47.9 |
| หลัง · medium | rain | 416.7 | 1116.7 | 2.4 | 199 | 192,705 | 84 | 60.7 |
| หลัง · high | street | 1000 | 1233.2 | 1.0 | 545 | 468,608 | 89 | 499.4 |
| หลัง · high | sukhumvit | 883.3 | 950 | 1.1 | 525 | 547,370 | 90 | 38.5 |
| หลัง · high | river | 533.3 | 600 | 1.9 | 146 | 235,252 | 94 | 47.6 |
| หลัง · high | night | 933.2 | 1033.4 | 1.1 | 522 | 472,390 | 109 | 50.7 |
| หลัง · high | rain | 933.3 | 1799.9 | 1.1 | 477 | 456,152 | 112 | 43.4 |
| หลัง · ultra | street | 1033.3 | 1183.3 | 1.0 | 591 | 527,124 | 92 | 520.5 |
| หลัง · ultra | sukhumvit | 983.3 | 1033.3 | 1.0 | 551 | 544,598 | 95 | 39.4 |
| หลัง · ultra | river | 633.2 | 683.3 | 1.6 | 160 | 265,304 | 98 | 42 |
| หลัง · ultra | night | 1066.6 | 1766.6 | 0.9 | 518 | 449,342 | 114 | 52.3 |
| หลัง · ultra | rain | 1116.6 | 1200 | 0.9 | 578 | 578,420 | 125 | 71.9 |
| หลัง · cinematic | street | 1016.6 | 1199.9 | 1.0 | 581 | 495,356 | 89 | 508.3 |
| หลัง · cinematic | sukhumvit | 966.6 | 1000 | 1.0 | 553 | 550,102 | 92 | 42.7 |
| หลัง · cinematic | river | 666.6 | 700 | 1.5 | 166 | 284,024 | 98 | 35.6 |
| หลัง · cinematic | night | 983.4 | 1066.5 | 1.0 | 522 | 462,486 | 115 | 76.2 |
| หลัง · cinematic | rain | 1100 | 1199.9 | 0.9 | 594 | 534,592 | 122 | 61.3 |

ข้อผิดพลาดในหน้าเว็บระหว่างวัด: ไม่มี

**มือถือ Pixel 7 (412×915, DPR 2.625)** — เวลาต่อเฟรม (มัธยฐาน / p95, ms) · draw calls · สามเหลี่ยม · เท็กซ์เจอร์บน GPU · JS heap (MB)

| รุ่น/ระดับ | มุม | เฟรม มัธยฐาน | p95 | ≈FPS | draw calls | สามเหลี่ยม | textures | heap MB |
|---|---|---|---|---|---|---|---|---|
| ก่อน (เดิม) | street | 66.7 | 100 | 15.0 | 116 | 84,044 | 19 | 38.7 |
| ก่อน (เดิม) | sukhumvit | 33.4 | 50 | 29.9 | 75 | 72,956 | 23 | 39.8 |
| ก่อน (เดิม) | river | 33.3 | 33.4 | 30.0 | 21 | 29,188 | 24 | 53.8 |
| ก่อน (เดิม) | night | 66.8 | 100 | 15.0 | 116 | 84,004 | 27 | 47.3 |
| ก่อน (เดิม) | rain | 66.7 | 83.4 | 15.0 | 119 | 90,120 | 28 | 33.9 |
| หลัง · low | street | 66.7 | 100 | 15.0 | 116 | 74,422 | 21 | 36.3 |
| หลัง · low | sukhumvit | 33.4 | 50 | 29.9 | 75 | 67,302 | 25 | 39.3 |
| หลัง · low | river | 16.7 | 33.4 | 59.9 | 20 | 27,522 | 26 | 71.6 |
| หลัง · low | night | 66.7 | 99.9 | 15.0 | 119 | 83,594 | 32 | 59.6 |
| หลัง · low | rain | 66.7 | 83.4 | 15.0 | 119 | 80,350 | 32 | 32.8 |
| หลัง · medium | street | 283.3 | 316.7 | 3.5 | 200 | 182,698 | 60 | 165.9 |
| หลัง · medium | sukhumvit | 199.9 | 950 | 5.0 | 184 | 195,048 | 60 | 44.2 |
| หลัง · medium | river | 166.7 | 200 | 6.0 | 57 | 94,710 | 67 | 32.9 |
| หลัง · medium | night | 250 | 450 | 4.0 | 197 | 173,553 | 81 | 55.8 |
| หลัง · medium | rain | 266.7 | 1033.3 | 3.7 | 170 | 151,140 | 83 | 39.4 |
| หลัง · auto→low | street | 66.7 | 99.9 | 15.0 | 115 | 71,466 | 20 | 40.7 |
| หลัง · auto→low | sukhumvit | 33.4 | 50.1 | 29.9 | 73 | 60,918 | 21 | 41.7 |
| หลัง · auto→low | river | 16.7 | 33.3 | 59.9 | 20 | 27,522 | 22 | 40 |
| หลัง · auto→low | night | 66.7 | 83.4 | 15.0 | 118 | 80,674 | 27 | 48.8 |
| หลัง · auto→low | rain | 66.7 | 83.4 | 15.0 | 118 | 77,430 | 27 | 33.7 |

ข้อผิดพลาดในหน้าเว็บระหว่างวัด: ไม่มี
<!--/BENCH-->

สรุปต้นทุน (คอม, มุม street, software rendering): PBR 2K ≈ +50 % เวลาเฟรม, เงา 2048 ≈ +25 %, SMAA ≈ +30 %, GTAO ≈ +80 % (render normal/depth รอบสอง) — วัดทีละตัวเลือกด้วย `setGfx` (บันทึกระหว่างพัฒนา). Low ใหม่เร็วกว่ารุ่นเดิมเพราะปิดเงาและลดระยะมองเห็น

## 5. ผลการทดสอบ

### การทดสอบกราฟิก (`tests/gfx1.mjs`) — ทุก preset, ทุกตัวเลือกมีผลจริงกับ renderer, เซฟ/โหลด, ถนนเปียก/แห้ง, หน้าตั้งค่า
<!--GFXTEST-->
| ข้อ | desktop | mobile | ipad |
|---|---|---|---|
| G1 preset low | ✅ | ✅ | ✅ |
| G1 preset medium | ✅ | ✅ | ✅ |
| G1 preset high | ✅ | ✅ | ✅ |
| G1 preset ultra | ✅ | ✅ | ✅ |
| G1 preset cinematic | ✅ | ✅ | ✅ |
| G1 auto detect | ✅ | ✅ | ✅ |
| G2 res 75% | ✅ | ✅ | ✅ |
| G2 shadow 2048 | ✅ | ✅ | ✅ |
| G2 textures PBR 1K | ✅ | ✅ | ✅ |
| G2 PBR maps on materials (BaseColor/Normal/Roughness/AO) | ✅ | ✅ | ✅ |
| G2 textures back to basic restores originals | ✅ | ✅ | ✅ |
| G2 AA SMAA | ✅ | ✅ | ✅ |
| G2 AA FXAA | ✅ | ✅ | ✅ |
| G2 AO (GTAO) | ✅ | ✅ | ✅ |
| G2 Bloom | ✅ | ✅ | ✅ |
| G2 physical sky | ✅ | ✅ | ✅ |
| G2 reflections: IBL environment + PBR water | ✅ | ✅ | ✅ |
| G2 view distance 280 | ✅ | ✅ | ✅ |
| G2 vegetation density 50% | ✅ | ✅ | ✅ |
| G2 NPC density | ✅ | ✅ | ✅ |
| G2 traffic density | ✅ | ✅ | ✅ |
| G2 FPS limit 30 | ✅ | ✅ | ✅ |
| G3 settings persist after reload | ✅ | ✅ | ✅ |
| G4 rain → roads wet + puddles | ✅ | ✅ | ✅ |
| G4 dries gradually after rain | ✅ | ✅ | ✅ |
| G4 weather effects "basic" disables wet surfaces | ✅ | ✅ | ✅ |
| G5 graphics sheet lists preset + 15 options | ✅ | ✅ | ✅ |
| G5 every option in the sheet changes its live value | ✅ | ✅ | ✅ |
| G6 no page errors | ✅ | ✅ | ✅ |
| **รวม** | **29/29** | **29/29** | **29/29** |
<!--/GFXTEST-->

### Regression ระบบเดิม (Phase 2–14 + walk-test) ทั้ง 3 อุปกรณ์
รันด้วยค่าเริ่มต้น (Auto → บนเครื่องทดสอบนี้ได้ Low เพราะเป็น software renderer). ชุดคอมรันบน build ก่อนการปรับสีครั้งสุดท้าย (โทนถนน, แสงสะท้อนพื้นใน IBL, การเคารพ `?loadRadius=`); ชุดมือถือ/iPad รันบน build สุดท้าย; `tests/gfx1.mjs` บนคอมรันซ้ำบน build สุดท้ายแล้ว 29/29
<!--REGRESSION-->
| ชุดทดสอบ | คอม | มือถือ Pixel 7 | iPad Pro 11 |
|---|---|---|---|
| tests/phase2.mjs | 13/13 ✅ | 13/13 ✅ | 13/13 ✅ |
| tests/phase3.mjs | 6/6 ✅ | 6/6 ✅ | 6/6 ✅ |
| tests/phase4.mjs | 5/5 ✅ | 5/5 ✅ | 5/5 ✅ |
| tests/phase5.mjs | 5/5 ✅ | 5/5 ✅ | 5/5 ✅ |
| tests/phase6.mjs | 7/7 ✅ | 7/7 ✅ | 7/7 ✅ |
| tests/phase7.mjs | 7/7 ✅ | 7/7 ✅ | 7/7 ✅ |
| tests/phase8.mjs | 8/8 ✅ | 7/7 ✅ | 7/7 ✅ |
| tests/phase9.mjs | 7/7 ✅ | 7/7 ✅ | 7/7 ✅ |
| tests/phase10.mjs | 6/6 ✅ | 6/6 ✅ | 6/6 ✅ |
| tests/phase11.mjs | 6/6 ✅ | 6/6 ✅ | 6/6 ✅ |
| tests/phase12.mjs | 8/8 ✅ | 8/8 ✅ | 8/8 ✅ |
| tests/phase13.mjs | 5/5 ✅ | 5/5 ✅ | 5/5 ✅ |
| tests/phase14.mjs | 8/8 ✅ | 8/8 ✅ | 8/8 ✅ |
| **รวม Phase 2–14** | **91/91** | **90/90** | **90/90** |
| tests/walk-test.mjs (ชุด Phase 1) | 4 ผ่าน · 3 ไม่ผ่าน แล้วสคริปต์หยุด ❌ (รุ่นเดิมก่อนแก้ก็ล้มจุดเดียวกัน) | 5 ผ่าน · 3 ไม่ผ่าน แล้วหยุด ❌ | 4 ผ่าน · 3 ไม่ผ่าน แล้วหยุด ❌ |
<!--/REGRESSION-->

## 6. ปัญหาที่ยังเหลือ (ตรงไปตรงมา)
- **`tests/walk-test.mjs` (ชุดทดสอบ Phase 1) ไม่ผ่าน 3 ข้อแล้วสคริปต์หยุด** บนทั้ง 3 อุปกรณ์ — ตรวจแล้วว่า **รุ่นก่อนแก้กราฟิกก็ล้มจุดเดียวกัน** (ทดสอบซ้ำกับ build เดิมที่เก็บไว้): ร้านเป้าหมายอยู่นอกจอเพราะจุดเริ่มย้ายไปหน้า BTS ปากน้ำตั้งแต่เฟสหลัง ๆ จึงไม่ใช่ผลจากงานรอบนี้ แต่ยังไม่ได้แก้สคริปต์
- ภาพ High ยัง “จาง/อมฟ้า” ในที่ร่ม (แสงท้องฟ้าจาก IBL) และหมอกขาว — ดีขึ้นจากรอบแรกที่ขาวโพลนจน bloom ท่วม แต่ยังไม่ถึงระดับ AAA; ต้องปรับบนจอ/GPU จริง
- **ไม่ได้วัดบน GPU จริง** — ตัวเลข FPS ทั้งหมดเป็น software rendering; ต้องวัดบนคอม/มือถือจริงก่อนตั้งค่า preset ให้ลงตัว
- หมอก (Fog เดิม) ยังเป็นสีไล่จากระบบเก่า ไม่ได้ดึงสีขอบฟ้าจาก physical sky → มองย้อนแดดตอนเย็นภาพจะขาวอมเทาเกินไป (เห็นใน `compare-river.jpg`)
- อาคารยังเป็นกล่อง extrude จาก OSM + atlas หน้าต่าง (ระยะ 4 ของ spec) — PBR ช่วยผิวสัมผัสแต่รูปทรงยังเรียบ; ต้นไม้ยังเป็น low-poly เดิมแม้ใน Ultra (ขัดกับ spec ข้อ 9/16 — **ยังไม่ผ่านเกณฑ์นั้น**)
- ไม่มี Cascaded Shadow Maps (shadow map เดียวตามผู้เล่น), SSR, volumetric light, motion blur, DoF, Photo Mode, Height/parallax, Emissive maps, texture 4K
- ฝนยังเป็นเส้น LineSegments เดิม ไม่มีละอองกระเซ็น/ล้อรถพ่นน้ำ, ไม่มีระบบเสียงใหม่
- น้ำยังไม่มี refraction, คลื่นเรือ, เส้นชายฝั่ง
- กลางคืน: ไฟถนน/ร้านยังเป็นแบบเดิม (ไม่ได้เพิ่ม light ต่อดวง)
- WebGPU ยังไม่ได้ทำ (เหตุผลในหัวข้อ 1)

## 7. แนวทางดำเนินการต่อ (ตามลำดับ spec)
1. **วัดบน GPU จริง** (คอมการ์ดจอแยก + มือถือระดับกลาง) ด้วยตัวทดสอบในเกม แล้วปรับ preset/Auto Detect
2. G3 ต่อ: หมอกจากสี physical sky, CSM 3 ชั้น, ไฟถนน/ร้านกลางคืนแบบ clustered, Emissive ป้ายร้าน
3. G4 โมเดล: ตึกแถวไทย (หน้าต่างบานเฟี้ยม ประตูเหล็กม้วน กันสาด ป้าย) แบบ modular glTF + LOD, ต้นไม้ glTF (CC0) แทน low-poly ใน High/Ultra, เสาไฟ/สายไฟ/มอเตอร์ไซค์/สองแถว — ทุกชิ้นระบุแหล่งและ license
4. G5 วันคืน/ฝน/น้ำ: ฝนแบบ particle + splash, refraction น้ำ, เสียงฝน
5. G6–G9 ตาม spec

ภาพตัวอย่าง: `docs/screenshots/gfx-*.jpg`
