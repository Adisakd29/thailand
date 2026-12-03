// Detailed trees near the camera (graphics option "ต้นไม้ละเอียด"): branches with bark texture + alpha-tested leaf cards + wind.
// The map's trees stay where they are (same positions, rotation and scale as the low-poly instances); within `radius`
// of the camera an instance is hidden in the low-poly InstancedMesh and drawn by the detailed one instead.
// Models: tools/blender/build_trees_hd.py → public/models/trees_hd.glb; textures: tools/textures/build_foliage.py (project-original).
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const CAP = 700;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/** wind: bend grows with height² (trunk stays put), leaves add a fast flutter; strength follows the weather */
function addWind(m: THREE.Material, u: { uTime: { value: number }; uWind: { value: number } }, flutter: number) {
  m.onBeforeCompile = sh => {
    sh.uniforms.uTime = u.uTime; sh.uniforms.uWind = u.uWind;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 ip = vec3(0.0);
          #ifdef USE_INSTANCING
            ip = instanceMatrix[3].xyz;
          #endif
          float ph = ip.x * 0.37 + ip.z * 0.21;
          float h = max(0.0, transformed.y) / 8.0;
          float bend = h * h * uWind;
          transformed.x += bend * (0.55 * sin(uTime * 1.1 + ph) + 0.25 * sin(uTime * 2.3 + ph * 1.7));
          transformed.z += bend * (0.35 * sin(uTime * 0.9 + ph * 1.3));
          ${flutter > 0 ? `transformed += normal * ${flutter.toFixed(3)} * uWind * h * sin(uTime * 6.0 + dot(position, vec3(3.1, 2.3, 1.7)) + ph);` : ''}
        }`);
  };
  m.customProgramCacheKey = () => 'wind' + flutter;
}

export class TreesHD {
  ready = false; radius = 0;
  private bark: THREE.InstancedMesh[] = []; private leaf: THREE.InstancedMesh[] = [];
  private u = { uTime: { value: 0 }, uWind: { value: 0.12 } };
  private t = 0; private hidden = new Map<THREE.InstancedMesh, Set<number>>();
  root = new THREE.Group();
  drawn = 0;
  constructor(private base: string) { this.root.name = 'treesHD'; }

  async load() {
    const tl = new THREE.TextureLoader();
    const [gl, leaves, bark, barkN] = await Promise.all([
      new GLTFLoader().loadAsync(this.base + 'models/trees_hd.glb'),
      tl.loadAsync(this.base + 'textures/foliage/leaves.png'), tl.loadAsync(this.base + 'textures/foliage/bark.png'), tl.loadAsync(this.base + 'textures/foliage/bark_n.png')]);
    leaves.colorSpace = THREE.SRGBColorSpace; bark.colorSpace = THREE.SRGBColorSpace;
    for (const t of [leaves, bark, barkN]) { t.anisotropy = 4; t.flipY = false; }
    bark.wrapS = bark.wrapT = barkN.wrapS = barkN.wrapT = THREE.RepeatWrapping;
    const barkM = new THREE.MeshStandardMaterial({ map: bark, normalMap: barkN, roughness: 0.92 });
    // leaves: cut-out cards, both faces lit; normals point away from the crown centre (rounded crown shading instead of flat cards)
    const leafM = new THREE.MeshStandardMaterial({ map: leaves, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.7 });
    const leafDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leaves, alphaTest: 0.5 });
    addWind(barkM, this.u, 0); addWind(leafM, this.u, 0.06); addWind(leafDepth, this.u, 0.06);
    const geo = new Map<string, THREE.BufferGeometry>();
    gl.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.updateWorldMatrix(true, false); geo.set(o.name, m.geometry.clone().applyMatrix4(m.matrixWorld)); } });
    for (let v = 0; v < 3; v++) {
      const b = geo.get(`hd${v}_bark`), l = geo.get(`hd${v}_leaf`); if (!b || !l) throw new Error('trees_hd.glb: variant ' + v);
      l.computeBoundingBox(); const c = new THREE.Vector3(); l.boundingBox!.getCenter(c); c.y -= 0.8;
      const p = l.attributes.position as THREE.BufferAttribute, n = l.attributes.normal as THREE.BufferAttribute, q = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) { q.fromBufferAttribute(p, i).sub(c); q.y *= 1.4; q.normalize(); n.setXYZ(i, q.x, q.y, q.z); }
      n.needsUpdate = true;
      const bi = new THREE.InstancedMesh(b, barkM, CAP), li = new THREE.InstancedMesh(l, leafM, CAP);
      li.customDepthMaterial = leafDepth;
      for (const im of [bi, li]) { im.count = 0; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.root.add(im); }
      this.bark.push(bi); this.leaf.push(li);
    }
    this.ready = true;
  }

  /** wind strength from the weather (0 calm … 1 storm) */
  setWind(w: number) { this.u.uWind.value = 0.12 + 0.55 * w; }

  /** restore every low-poly instance (detail off) */
  private restoreAll() {
    for (const [im, set] of this.hidden) { const orig = im.userData.treeMats as Float32Array | undefined; if (orig) for (const i of set) im.instanceMatrix.array.set(orig.subarray(i * 16, i * 16 + 16), i * 16); im.instanceMatrix.needsUpdate = true; }
    this.hidden.clear();
    for (const im of [...this.bark, ...this.leaf]) im.count = 0; this.drawn = 0;
  }

  update(dt: number, scene: THREE.Object3D, cam: THREE.Vector3) {
    this.u.uTime.value += dt;
    if (!this.ready) return;
    if (this.radius <= 0) { if (this.hidden.size || this.drawn) this.restoreAll(); return; }
    this.t += dt; if (this.t < 0.25) return; this.t = 0;
    const R2 = this.radius * this.radius, counts = [0, 0, 0];
    const w = new THREE.Matrix4(), seen = new Set<THREE.InstancedMesh>();
    scene.traverse(o => {
      const im = o as THREE.InstancedMesh; const v = o.userData.treeVariant as number | undefined;
      if (v === undefined || !im.isInstancedMesh || !im.parent?.visible) return;
      seen.add(im);
      if (!im.userData.treeMats) im.userData.treeMats = new Float32Array(im.instanceMatrix.array);
      const orig = im.userData.treeMats as Float32Array; let set = this.hidden.get(im); if (!set) { set = new Set(); this.hidden.set(im, set); }
      let dirty = false; im.updateWorldMatrix(true, false);
      for (let i = 0; i < im.count; i++) {
        const o16 = i * 16;
        w.fromArray(orig, o16).premultiply(im.matrixWorld);
        const dx = w.elements[12] - cam.x, dz = w.elements[14] - cam.z;
        const near = dx * dx + dz * dz < R2 && counts[v] < CAP;
        if (near) {
          this.bark[v].setMatrixAt(counts[v], w); this.leaf[v].setMatrixAt(counts[v], w); counts[v]++;
          if (!set.has(i)) { set.add(i); im.setMatrixAt(i, ZERO); dirty = true; }
        } else if (set.has(i)) { set.delete(i); im.instanceMatrix.array.set(orig.subarray(o16, o16 + 16), o16); dirty = true; }
      }
      if (dirty) im.instanceMatrix.needsUpdate = true;
    });
    for (const im of [...this.hidden.keys()]) if (!seen.has(im)) this.hidden.delete(im);   // chunk unloaded
    for (let v = 0; v < 3; v++) for (const im of [this.bark[v], this.leaf[v]]) { im.count = counts[v]; im.instanceMatrix.needsUpdate = true; }
    this.drawn = counts[0] + counts[1] + counts[2];
  }
}
