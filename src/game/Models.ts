// โมเดลที่ปั้นด้วย Blender (tools/blender/*.py → public/models/*.glb) และตัวช่วยท่าทางของโครงกระดูก
// ท่าทางยังคำนวณในโค้ด (เดิน/วิ่ง/นั่ง/กิน) แล้วแปลงเป็นการหมุนกระดูก จึงไม่ต้องมีไฟล์แอนิเมชันแยก
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface Models { chars: Map<string, THREE.Object3D>; vehicles: Map<string, THREE.Mesh>; props: Map<string, THREE.BufferGeometry>; }

/** โหลดไฟล์โมเดล — ถ้าโหลดไม่ได้ เกมจะกลับไปใช้โมเดลรูปทรงพื้นฐานแบบเดิม */
export async function loadModels(base: string): Promise<Models | null> {
  const loader = new GLTFLoader();
  const out: Models = { chars: new Map(), vehicles: new Map(), props: new Map() };
  const get = (f: string) => loader.loadAsync(base + f).catch(e => { console.warn('model', f, e); return null; });
  const [chars, veh, props] = await Promise.all([get('characters.glb'), get('vehicles.glb'), get('props.glb')]);
  if (!chars) return null;
  for (const o of chars.scene.children) out.chars.set(o.name.replace(/_rig$/, ''), o);
  if (veh) veh.scene.traverse(o => { if ((o as THREE.Mesh).isMesh) out.vehicles.set(o.name, o as THREE.Mesh); });
  for (const m of out.vehicles.values()) addPartAttr(m.geometry);
  if (props) props.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.updateWorldMatrix(true, false); out.props.set(o.name, staticGeo(m)); } });
  for (const o of out.chars.values()) o.traverse(c => { if ((c as THREE.SkinnedMesh).isSkinnedMesh) addPartAttr((c as THREE.Mesh).geometry); });
  return out;
}

/** baked, vertex-coloured (rgb) geometry with only position/normal/color — matches the scene's GeomBuilder meshes */
export function staticGeo(m: THREE.Mesh) {
  const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
  const c = g.attributes.color as THREE.BufferAttribute | undefined, n = g.attributes.position.count;
  const rgb = new Float32Array(n * 3); for (let i = 0; i < n; i++) { rgb[i * 3] = c ? c.getX(i) : 1; rgb[i * 3 + 1] = c ? c.getY(i) : 1; rgb[i * 3 + 2] = c ? c.getZ(i) : 1; }
  for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a);
  g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  g.computeBoundingSphere();
  return g;
}

/** part id (stored by Blender in the "part" UV map: u = (id + 0.5) / 16) -> float attribute partId */
function addPartAttr(g: THREE.BufferGeometry) {
  if (g.attributes.partId) return;
  const uv = g.attributes.uv as THREE.BufferAttribute | undefined; const n = g.attributes.position.count;
  const a = new Float32Array(n); if (uv) for (let i = 0; i < n; i++) a[i] = Math.floor(uv.getX(i) * 16);
  g.setAttribute('partId', new THREE.BufferAttribute(a, 1));
}

export const key = (n: string) => n.replace(/[^a-zA-Z]/g, '').toLowerCase();   // "thigh.L" / "thighL" -> "thighl"

export interface Rig {
  root: THREE.Object3D; mesh: THREE.SkinnedMesh; bones: Map<string, THREE.Bone>;
  rest: Map<string, { q: THREE.Quaternion; p: THREE.Vector3; O: THREE.Quaternion; OpInv: THREE.Quaternion }>;
}

/** clone a character (own skeleton, shared geometry) and remember each bone's rest orientation in model space */
export function instRig(template: THREE.Object3D): Rig {
  const root = SkeletonUtils.clone(template);
  root.position.set(0, 0, 0); root.rotation.set(0, 0, 0); root.updateMatrixWorld(true);
  let mesh: THREE.SkinnedMesh | null = null; const bones = new Map<string, THREE.Bone>();
  root.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; if ((o as THREE.Bone).isBone) bones.set(key(o.name), o as THREE.Bone); });
  const rootInv = root.getWorldQuaternion(new THREE.Quaternion()).invert();
  const rest = new Map<string, { q: THREE.Quaternion; p: THREE.Vector3; O: THREE.Quaternion; OpInv: THREE.Quaternion }>();
  for (const [k, b] of bones) {
    const O = rootInv.clone().multiply(b.getWorldQuaternion(new THREE.Quaternion()));
    const Op = rootInv.clone().multiply(b.parent!.getWorldQuaternion(new THREE.Quaternion()));
    rest.set(k, { q: b.quaternion.clone(), p: b.position.clone(), O, OpInv: Op.invert() });
  }
  return { root, mesh: mesh!, bones, rest };
}

const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3();
/** rotate a bone by an euler given in the character's own axes (x = right, y = up, z = forward) about its joint */
export function setBone(r: Rig, name: string, x: number, y = 0, z = 0) {
  const b = r.bones.get(name), s = r.rest.get(name); if (!b || !s) return;
  _q.setFromEuler(_e.set(x, y, z));
  b.quaternion.copy(s.OpInv).multiply(_q).multiply(s.O);
}
/** move a bone (metres, character axes) from its rest position */
export function offsetBone(r: Rig, name: string, dx: number, dy: number, dz: number) {
  const b = r.bones.get(name), s = r.rest.get(name); if (!b || !s) return;
  b.position.copy(s.p).add(_v.set(dx, dy, dz).applyQuaternion(s.OpInv));
}

/**
 * vertex-colour material for the models. Optional per-instance palette recolours parts
 * 0 skin, 1 top, 2 bottom, 3 hair, 4 shoes, 7 accessory (NPC variety, vehicle body colour);
 * stripes paints horizontal stripes on part 1 (the player's shirt) from the bind-pose height.
 */
export function modelMaterial(opts: { palette?: THREE.Color[]; stripes?: THREE.Color; skinning?: boolean } = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0 });
  const uPal = { value: opts.palette ?? [] };
  const uStripe = { value: opts.stripes ?? new THREE.Color(1, 1, 1) };
  const pal = !!opts.palette, str = !!opts.stripes;
  m.onBeforeCompile = sh => {
    sh.uniforms.uPal = uPal; sh.uniforms.uStripe = uStripe;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute float partId; varying float vPart; varying float vBindY;${pal ? ' uniform vec3 uPal[6];' : ''}`)
      .replace('#include <color_vertex>', `#include <color_vertex>
      vPart = partId; vBindY = position.y;
      ${pal ? `{ int p = int(partId + 0.5);
        if (p == 0) vColor.rgb = uPal[0]; else if (p == 1) vColor.rgb = uPal[1]; else if (p == 2) vColor.rgb = uPal[2];
        else if (p == 3) vColor.rgb = uPal[3]; else if (p == 4) vColor.rgb = uPal[4]; else if (p == 7) vColor.rgb = uPal[5]; }` : ''}`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying float vPart; varying float vBindY; uniform vec3 uStripe;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      ${str ? 'if (abs(vPart - 1.0) < 0.5 && fract(vBindY * 15.0) < 0.42) diffuseColor.rgb = uStripe;' : ''}`);
  };
  m.customProgramCacheKey = () => `model-${pal ? 'p' : ''}${str ? 's' : ''}`;
  return { mat: m, uPal };
}
