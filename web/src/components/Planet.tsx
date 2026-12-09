'use client';

import { useEffect, useRef } from 'react';
import { GLM } from '@/lib/glm';

/* Earth at night (NASA Black Marble), turning on its own clock. Holders sit where the city lights are. Each floor is
 * someone's laptop running GLM-5.2: at every one of the 75 expert layers it sends one 12 KB vector to the 8 seats the
 * router picked and waits for 8 answers back, then moves out a layer. One floor is followed and reported through
 * onTelemetry; a few others run behind it. Routing is illustrative in GLM-5.2's exact shape. No pointer following;
 * with reduced motion it holds one frame. */

export type Telemetry = {
  token: number;
  layer: number;
  phase: 'out' | 'back';
  experts: number[];
  calledThisToken: number;
};

type Props = {
  layout: 'wide' | 'narrow' | 'horizon';
  onTelemetry?: (t: Telemetry) => void;
  floorTag?: React.RefObject<HTMLDivElement | null>;
};

const OUT_MS = 330;
const HOLD_MS = 90;
const BACK_MS = 330;
const GAP_MS = 40;
export const LAYER_MS = OUT_MS + HOLD_MS + BACK_MS + GAP_MS;
export const SLOWDOWN = Math.round(LAYER_MS / 20);

const deg = Math.PI / 180;
const AIR = 0x93f0b0;
const OUT = 0xe9eef6;
const NODE_COUNT = 1600;
const BACKGROUND_FLOORS = 4;

type Three = typeof import('three');

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cityNodes(img: HTMLImageElement, n: number, rand: () => number): [number, number][] {
  const w = 512, h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  const cells: { x: number; y: number; wgt: number }[] = [];
  let total = 0;
  for (let y = 8; y < h - 8; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const warm = px[i] - px[i + 2] * 0.7;
      if (warm > 14) {
        const wgt = Math.min(1, (warm - 14) / 70) ** 1.4;
        cells.push({ x, y, wgt });
        total += wgt;
      }
    }
  }
  const out: [number, number][] = [];
  if (!cells.length) return out;
  for (let k = 0; k < n; k++) {
    let r = rand() * total;
    let cell = cells[cells.length - 1];
    for (const cand of cells) {
      if ((r -= cand.wgt) <= 0) {
        cell = cand;
        break;
      }
    }
    const u = (cell.x + rand()) / w;
    const v = (cell.y + rand()) / h;
    out.push([90 - v * 180, u * 360 - 180]);
  }
  return out;
}

export default function Planet({ layout, onTelemetry, floorTag }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const tele = useRef(onTelemetry);
  useEffect(() => {
    tele.current = onTelemetry;
  }, [onTelemetry]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let gone = false;
    let cleanup = () => {};

    (async () => {
      const THREE: Three = await import('three');
      if (gone) return;
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      let renderer: import('three').WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
      } catch {
        el.dataset.failed = '1';
        return;
      }
      el.appendChild(canvas);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
      const world = new THREE.Group();
      scene.add(world);
      world.rotation.set(layout === 'horizon' ? -0.5 : 0.42, 0, layout === 'horizon' ? 0 : -0.16);
      const bgFloors = layout === 'horizon' ? 7 : BACKGROUND_FLOORS;
      const spin = new THREE.Group();
      spin.rotation.y = 2.35;
      world.add(spin);

      const point = (lat: number, lon: number, r = 1) => {
        const phi = (lon + 180) * deg;
        const theta = (90 - lat) * deg;
        return new THREE.Vector3(-r * Math.cos(phi) * Math.sin(theta), r * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta));
      };

      const small = window.innerWidth < 900;
      const src = small ? '/earth/earth-night-2k.webp' : '/earth/earth-night-4k.webp';
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
      try {
        await img.decode();
      } catch {
        el.dataset.failed = '1';
        renderer.dispose();
        canvas.remove();
        return;
      }
      if (gone) return;
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.NoColorSpace;
      tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      tex.needsUpdate = true;

      const sun = new THREE.Vector3(-0.75, 0.55, 0.35).normalize();
      const earth = new THREE.Mesh(
        new THREE.SphereGeometry(1, 160, 120),
        new THREE.ShaderMaterial({
          uniforms: { map: { value: tex }, sun: { value: sun } },
          vertexShader: `
            varying vec2 vUv; varying vec3 vN; varying vec3 vV;
            void main(){
              vUv = uv;
              vec4 wp = modelMatrix * vec4(position, 1.0);
              vN = normalize(mat3(modelMatrix) * normal);
              vV = normalize(cameraPosition - wp.xyz);
              gl_Position = projectionMatrix * viewMatrix * wp;
            }`,
          fragmentShader: `
            uniform sampler2D map; uniform vec3 sun;
            varying vec2 vUv; varying vec3 vN; varying vec3 vV;
            void main(){
              vec3 c = texture2D(map, vUv).rgb;
              float lum = dot(c, vec3(0.299, 0.587, 0.114));
              float warm = smoothstep(0.04, 0.2, c.r - c.b * 0.7);
              vec3 land = vec3(pow(lum, 0.92)) * vec3(0.8, 0.87, 1.0) * 1.45;
              vec3 city = min(vec3(1.0), c * vec3(1.85, 1.3, 0.78) * 2.6);
              float facing = max(dot(vN, vV), 0.0);
              float lit = 0.62 + 0.38 * smoothstep(-0.3, 0.8, dot(vN, sun));
              land *= lit * (0.6 + 0.4 * smoothstep(0.0, 0.45, facing));
              vec3 col = mix(land, city, warm);
              float rim = pow(1.0 - facing, 3.0);
              col += vec3(0.42, 0.56, 0.78) * rim * 0.36;
              gl_FragColor = vec4(col, 1.0);
            }`,
        }),
      );
      spin.add(earth);

      const shell = (r: number, frag: string, side: import('three').Side) =>
        new THREE.Mesh(
          new THREE.SphereGeometry(r, 128, 96),
          new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            side,
            vertexShader: `
              varying vec3 vN; varying vec3 vV;
              void main(){
                vec4 wp = modelMatrix * vec4(position, 1.0);
                vN = normalize(mat3(modelMatrix) * normal);
                vV = normalize(cameraPosition - wp.xyz);
                gl_Position = projectionMatrix * viewMatrix * wp;
              }`,
            fragmentShader: frag,
          }),
        );
      world.add(
        shell(
          1.075,
          `varying vec3 vN; varying vec3 vV;
           void main(){
             float d = clamp(-dot(vN, vV), 0.0, 1.0);
             float a = pow(d, 2.4) * 0.5;
             gl_FragColor = vec4(vec3(0.36, 0.52, 0.78), a);
           }`,
          THREE.BackSide,
        ),
      );
      world.add(
        shell(
          1.016,
          `varying vec3 vN; varying vec3 vV;
           void main(){
             float rim = 1.0 - max(dot(vN, vV), 0.0);
             float band = smoothstep(0.86, 0.995, rim) * (1.0 - smoothstep(0.995, 1.0, rim));
             gl_FragColor = vec4(vec3(0.58, 0.94, 0.69), band * 0.55);
           }`,
          THREE.FrontSide,
        ),
      );

      const rand = seeded(19200);
      const coords = cityNodes(img, NODE_COUNT, rand);
      const nodes = coords.map(([lat, lon]) => point(lat, lon, 1.003));
      const heat = new Float32Array(nodes.length);
      const nodeGeo = new THREE.BufferGeometry();
      nodeGeo.setAttribute('position', new THREE.Float32BufferAttribute(nodes.flatMap((v) => [v.x, v.y, v.z]), 3));
      const heatAttr = new THREE.BufferAttribute(heat, 1);
      nodeGeo.setAttribute('heat', heatAttr);
      const dpr = renderer.getPixelRatio();
      const nodeMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { px: { value: dpr }, air: { value: new THREE.Color(AIR) } },
        vertexShader: `
          attribute float heat; uniform float px; varying float vHeat; varying float vFace;
          void main(){
            vHeat = heat;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vec3 n = normalize(wp.xyz - (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz);
            vFace = dot(n, normalize(cameraPosition - wp.xyz));
            gl_PointSize = px * (1.6 + heat * 3.4);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }`,
        fragmentShader: `
          uniform vec3 air; varying float vHeat; varying float vFace;
          void main(){
            if (vFace < 0.02) discard;
            vec2 d = gl_PointCoord - 0.5;
            float r = length(d);
            if (r > 0.5) discard;
            vec3 base = vec3(0.86, 0.9, 0.97);
            vec3 col = mix(base, air, vHeat);
            float a = (0.36 + 0.64 * vHeat) * smoothstep(0.5, 0.18, r) * smoothstep(0.02, 0.3, vFace);
            gl_FragColor = vec4(col, a);
          }`,
      });
      spin.add(new THREE.Points(nodeGeo, nodeMat));

      const zAxis = new THREE.Vector3(0, 0, 1);
      const scratchN = new THREE.Vector3();
      type Arc = { line: import('three').Mesh; mat: import('three').ShaderMaterial; pts: import('three').Vector3[]; busy: boolean };
      const ARC_PTS = 64;
      const res = new THREE.Vector2(1, 1);
      const arcMat = () =>
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          uniforms: {
            head: { value: 0 }, tail: { value: 0.55 }, color: { value: new THREE.Color(OUT) }, alpha: { value: 1 },
            width: { value: 1 }, res: { value: res },
          },
          vertexShader: `
            attribute vec3 nextP; attribute float side; attribute float t;
            uniform vec2 res; uniform float width; varying float vT;
            void main(){
              vT = t;
              vec4 a = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
              vec4 b = projectionMatrix * modelViewMatrix * vec4(nextP, 1.0);
              vec2 sa = a.xy / a.w * res; vec2 sb = b.xy / b.w * res;
              vec2 d = sb - sa;
              vec2 dir = length(d) > 1e-5 ? normalize(d) : vec2(1.0, 0.0);
              vec2 n = vec2(-dir.y, dir.x);
              a.xy += n * side * width / res * a.w;
              gl_Position = a;
            }`,
          fragmentShader: `
            uniform float head; uniform float tail; uniform vec3 color; uniform float alpha; varying float vT;
            void main(){
              if (vT > head || vT < head - tail) discard;
              float a = smoothstep(head - tail, head, vT);
              gl_FragColor = vec4(color, a * a * alpha);
            }`,
        });
      const arcs: Arc[] = [];
      const sideAttr = new Float32Array(ARC_PTS * 2);
      const tAttr = new Float32Array(ARC_PTS * 2);
      const index: number[] = [];
      for (let i = 0; i < ARC_PTS; i++) {
        sideAttr[i * 2] = 1;
        sideAttr[i * 2 + 1] = -1;
        tAttr[i * 2] = tAttr[i * 2 + 1] = i / (ARC_PTS - 1);
        if (i < ARC_PTS - 1) {
          const k = i * 2;
          index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      }
      for (let i = 0; i < 8 * 2 * (bgFloors + 1) + 8; i++) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ARC_PTS * 6), 3));
        geo.setAttribute('nextP', new THREE.BufferAttribute(new Float32Array(ARC_PTS * 6), 3));
        geo.setAttribute('side', new THREE.BufferAttribute(sideAttr, 1));
        geo.setAttribute('t', new THREE.BufferAttribute(tAttr, 1));
        geo.setIndex(index);
        const mat = arcMat();
        const line = new THREE.Mesh(geo, mat);
        line.frustumCulled = false;
        line.visible = false;
        spin.add(line);
        arcs.push({ line, mat, pts: Array.from({ length: ARC_PTS }, () => new THREE.Vector3()), busy: false });
      }
      const va = new THREE.Vector3(), vb = new THREE.Vector3();
      const takeArc = (a: import('three').Vector3, b: import('three').Vector3, color: number, alpha: number, width: number): Arc | null => {
        const arc = arcs.find((x) => !x.busy);
        if (!arc) return null;
        arc.busy = true;
        const angle = a.angleTo(b);
        const lift = 0.07 + 0.55 * (angle / Math.PI);
        va.copy(a).normalize();
        vb.copy(b).normalize();
        const s = Math.sin(angle);
        for (let i = 0; i < ARC_PTS; i++) {
          const t = i / (ARC_PTS - 1);
          const v = arc.pts[i];
          if (s < 1e-6) v.copy(va);
          else v.copy(va).multiplyScalar(Math.sin((1 - t) * angle) / s).addScaledVector(vb, Math.sin(t * angle) / s);
          v.normalize().multiplyScalar(1.004 + lift * Math.sin(Math.PI * t));
        }
        const pos = arc.line.geometry.getAttribute('position') as import('three').BufferAttribute;
        const nxt = arc.line.geometry.getAttribute('nextP') as import('three').BufferAttribute;
        for (let i = 0; i < ARC_PTS; i++) {
          const p = arc.pts[i];
          const q = i < ARC_PTS - 1 ? arc.pts[i + 1] : scratchN.copy(p).multiplyScalar(2).sub(arc.pts[i - 1]);
          for (const k of [i * 2, i * 2 + 1]) {
            pos.setXYZ(k, p.x, p.y, p.z);
            nxt.setXYZ(k, q.x, q.y, q.z);
          }
        }
        pos.needsUpdate = true;
        nxt.needsUpdate = true;
        arc.mat.uniforms.color.value.setHex(color);
        arc.mat.uniforms.alpha.value = alpha;
        arc.mat.uniforms.width.value = width * dpr;
        arc.mat.uniforms.head.value = 0;
        arc.line.visible = true;
        return arc;
      };
      const freeArc = (arc: Arc | null) => {
        if (!arc) return;
        arc.busy = false;
        arc.line.visible = false;
      };
      const along = (arc: Arc, t: number, into: import('three').Vector3) => {
        const f = Math.max(0, Math.min(1, t)) * (ARC_PTS - 1);
        const i = Math.min(ARC_PTS - 2, Math.floor(f));
        return into.copy(arc.pts[i]).lerp(arc.pts[i + 1], f - i);
      };

      const HEADS = arcs.length;
      const headPos = new Float32Array(HEADS * 3);
      const headCol = new Float32Array(HEADS * 3);
      const headSize = new Float32Array(HEADS);
      const headGeo = new THREE.BufferGeometry();
      const headPosAttr = new THREE.BufferAttribute(headPos, 3);
      const headColAttr = new THREE.BufferAttribute(headCol, 3);
      const headSizeAttr = new THREE.BufferAttribute(headSize, 1);
      headGeo.setAttribute('position', headPosAttr);
      headGeo.setAttribute('color', headColAttr);
      headGeo.setAttribute('size', headSizeAttr);
      const heads = new THREE.Points(
        headGeo,
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          uniforms: { px: { value: dpr } },
          vertexShader: `
            attribute vec3 color; attribute float size; uniform float px; varying vec3 vC; varying float vS;
            void main(){ vC = color; vS = size; gl_PointSize = px * size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
          fragmentShader: `
            varying vec3 vC; varying float vS;
            void main(){
              if (vS <= 0.0) discard;
              float r = length(gl_PointCoord - 0.5);
              if (r > 0.5) discard;
              float core = smoothstep(0.22, 0.0, r);
              float halo = smoothstep(0.5, 0.1, r) * 0.35;
              gl_FragColor = vec4(mix(vC, vec3(1.0), core * 0.6), core + halo);
            }`,
        }),
      );
      heads.frustumCulled = false;
      spin.add(heads);

      type Ping = { mesh: import('three').Mesh; mat: import('three').MeshBasicMaterial; born: number; busy: boolean; size: number };
      const ringGeo = new THREE.RingGeometry(0.0072, 0.0086, 48);
      const pings: Ping[] = Array.from({ length: 64 }, () => {
        const mat = new THREE.MeshBasicMaterial({ color: AIR, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
        const mesh = new THREE.Mesh(ringGeo, mat);
        mesh.visible = false;
        spin.add(mesh);
        return { mesh, mat, born: 0, busy: false, size: 1 };
      });
      const ping = (at: import('three').Vector3, now: number, color: number, size: number) => {
        const p = pings.find((x) => !x.busy) ?? pings[0];
        p.busy = true;
        p.born = now;
        p.size = size;
        p.mat.color.setHex(color);
        p.mesh.position.copy(at).multiplyScalar(1.004);
        p.mesh.quaternion.setFromUnitVectors(zAxis, scratchN.copy(at).normalize());
        p.mesh.visible = true;
      };

      const frameGeo = new THREE.RingGeometry(0.011, 0.0135, 4, 1, Math.PI / 4);
      const floorMark = new THREE.Mesh(frameGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }));
      spin.add(floorMark);

      type Call = { node: number; out: Arc | null; back: Arc | null; pinged: boolean };
      type Floor = { main: boolean; at: import('three').Vector3; token: number; layer: number; started: number; calls: Call[]; experts: number[]; alpha: number; idle: number };

      const scratch = new THREE.Vector3();
      const center = new THREE.Vector3();
      const camDir = new THREE.Vector3();
      const facing = (v: import('three').Vector3) => {
        scratch.copy(v).applyMatrix4(spin.matrixWorld);
        center.setFromMatrixPosition(spin.matrixWorld);
        camDir.copy(camera.position).sub(scratch).normalize();
        return scratch.sub(center).normalize().dot(camDir);
      };
      const screenOf = (v: import('three').Vector3, w: number, h: number) => {
        scratch.copy(v).applyMatrix4(spin.matrixWorld).project(camera);
        return [(scratch.x * 0.5 + 0.5) * w, (-scratch.y * 0.5 + 0.5) * h] as const;
      };

      const spot = layout === 'wide' ? { x: 0.7, y: 0.46, top: 0, bottom: 0.72, face: 0.45 }
        : layout === 'narrow' ? { x: 0.45, y: 0.42, top: 0.1, bottom: 0.72, face: 0.45 }
        : { x: 0.5, y: 0.8, top: 0.56, bottom: 0.97, face: 0.22 };
      const pickFloorSpot = (preferX: number, w: number, h: number, preferY = 0.45) => {
        scene.updateMatrixWorld();
        camera.updateMatrixWorld();
        let best = 0, score = -Infinity;
        for (let k = 0; k < 160; k++) {
          const i = Math.floor(rand() * nodes.length);
          const f = facing(nodes[i]);
          if (f < spot.face) continue;
          const [x, y] = screenOf(nodes[i], w, h);
          if (x < 40 || x > w - 160 || y < Math.max(layout === 'horizon' ? 0 : 90, h * spot.top) || y > h * spot.bottom) continue;
          const sc = f * 0.6 - Math.abs(x / w - preferX) * 1.5 - Math.abs(y / h - preferY) * 1.5 + rand() * 0.2;
          if (sc > score) {
            score = sc;
            best = i;
          }
        }
        return nodes[best].clone();
      };

      const pickSeats = (floor: Floor) => {
        const set = new Set<number>();
        while (set.size < GLM.topK) set.add(Math.floor(rand() * GLM.experts));
        floor.experts = [...set].sort((a, b) => a - b);
        const chosen = new Set<number>();
        floor.calls = floor.experts.map(() => {
          let node = 0, best = -Infinity;
          for (let k = 0; k < (floor.main ? 24 : 6); k++) {
            const i = Math.floor(rand() * nodes.length);
            if (chosen.has(i)) continue;
            const ang = nodes[i].angleTo(floor.at);
            const face = facing(nodes[i]);
            const span = floor.main ? ang > 0.22 && ang < 1.25 : ang > 0.1 && ang < 1.5;
            const sc = (floor.main ? (face > 0.25 ? face : -2) : face > -0.05 ? 0 : -2) + (span ? 0.6 : -1.5) + rand() * 0.6;
            if (sc > best) {
              best = sc;
              node = i;
            }
          }
          chosen.add(node);
          return { node, out: null, back: null, pinged: false };
        });
      };

      const floors: Floor[] = [];
      let w = 0, h = 0;
      const resize = () => {
        const r = el.getBoundingClientRect();
        if (r.width === w && r.height === h) return false;
        w = r.width;
        h = r.height;
        renderer.setSize(w, h, false);
        res.set((w * dpr) / 2, (h * dpr) / 2);
        camera.aspect = w / Math.max(1, h);
        if (layout === 'wide') {
          camera.position.set(0, 0, 5.2);
          const fit = Math.max(1, (1.55 / camera.aspect));
          camera.position.z = 5.2 * fit;
          world.position.set(1.12, -0.64, 0);
          world.scale.setScalar(1.42);
        } else if (layout === 'horizon') {
          camera.position.set(0, 0, 5.2);
          const k = Math.min(2.25, Math.max(1.25, camera.aspect * 1.35));
          const limb = camera.aspect >= 1 ? 0.63 : 0.7;
          world.position.set(0, (0.5 - limb) * 2 * 1.3934 - k, 0);
          world.scale.setScalar(k);
        } else {
          camera.position.set(0, 0, 5.4);
          world.position.set(0, -0.18, 0);
          world.scale.setScalar(Math.min(1.25, 0.95 * Math.max(0.9, camera.aspect * 1.25)));
        }
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        return true;
      };
      resize();
      scene.updateMatrixWorld();

      const startLayer = (f: Floor, now: number) => {
        for (const c of f.calls) {
          freeArc(c.out);
          freeArc(c.back);
        }
        f.started = now;
        pickSeats(f);
        if (f.main) ping(f.at, now, 0xffffff, 1.6);
        if (f.main) {
          tele.current?.({ token: f.token, layer: f.layer, phase: 'out', experts: f.experts, calledThisToken: f.layer * GLM.topK });
        }
      };
      const newFloor = (main: boolean, now: number): Floor => {
        const f: Floor = {
          main,
          at: main ? pickFloorSpot(spot.x, w, h, spot.y) : pickFloorSpot(rand(), w, h, spot.top + rand() * (spot.bottom - spot.top)),
          token: 1,
          layer: 0,
          started: now,
          calls: [],
          experts: [],
          alpha: main ? 1 : 0.42,
          idle: 0,
        };
        startLayer(f, now);
        return f;
      };

      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const born = performance.now();
      floors.push(newFloor(true, born));
      for (let i = 0; i < bgFloors; i++) {
        const f = newFloor(false, born - rand() * LAYER_MS * 4);
        f.layer = Math.floor(rand() * GLM.sparse);
        floors.push(f);
      }

      const stepFloor = (f: Floor, now: number) => {
        let age = now - f.started;
        while (age >= LAYER_MS) {
          f.layer++;
          if (f.layer >= GLM.sparse) {
            f.layer = 0;
            f.token++;
            if (!f.main && facing(f.at) < 0.15) f.at = pickFloorSpot(rand(), w, h, spot.top + rand() * (spot.bottom - spot.top));
            if (f.main && facing(f.at) < spot.face) f.at = pickFloorSpot(spot.x, w, h, spot.y);
          }
          startLayer(f, f.started + LAYER_MS);
          age = now - f.started;
        }
        for (const c of f.calls) {
          const to = nodes[c.node];
          if (age < OUT_MS) {
            if (!c.out) c.out = takeArc(f.at, to, OUT, f.alpha, f.main ? 0.85 : 0.5);
            if (c.out) c.out.mat.uniforms.head.value = (age / OUT_MS) * 1.5;
          } else if (age < OUT_MS + HOLD_MS) {
            if (c.out) c.out.mat.uniforms.head.value = 1.5;
            if (!c.pinged) {
              c.pinged = true;
              heat[c.node] = 1;
              if (f.main || rand() < 0.35) ping(to, now, 0x93f0b0, f.main ? 1.4 : 1);
            }
          } else {
            freeArc(c.out);
            c.out = null;
            const t = (age - OUT_MS - HOLD_MS) / BACK_MS;
            if (t <= 1.25) {
              if (!c.back) c.back = takeArc(to, f.at, AIR, f.alpha, f.main ? 0.85 : 0.5);
              if (c.back) c.back.mat.uniforms.head.value = t * 1.5;
            } else {
              freeArc(c.back);
              c.back = null;
            }
          }
        }
        if (f.main && age >= OUT_MS + HOLD_MS && !f.idle) {
          f.idle = 1;
          tele.current?.({ token: f.token, layer: f.layer, phase: 'back', experts: f.experts, calledThisToken: (f.layer + 1) * GLM.topK });
        }
        if (age < OUT_MS + HOLD_MS) f.idle = 0;
      };

      const outCol = new THREE.Color(OUT);
      const airCol = new THREE.Color(AIR);
      const drawHeads = (now: number) => {
        let k = 0;
        for (const f of floors) {
          const age = now - f.started;
          for (const c of f.calls) {
            const arc = c.out ?? c.back;
            if (!arc || k >= HEADS) continue;
            const t = c.out ? age / OUT_MS : (age - OUT_MS - HOLD_MS) / BACK_MS;
            if (t <= 0 || t >= 1) continue;
            along(arc, t, scratch);
            headPos[k * 3] = scratch.x;
            headPos[k * 3 + 1] = scratch.y;
            headPos[k * 3 + 2] = scratch.z;
            const col = c.out ? outCol : airCol;
            headCol[k * 3] = col.r;
            headCol[k * 3 + 1] = col.g;
            headCol[k * 3 + 2] = col.b;
            headSize[k] = f.main ? 7 : 4.2;
            k++;
          }
        }
        for (let i = k; i < HEADS; i++) headSize[i] = 0;
        headPosAttr.needsUpdate = true;
        headColAttr.needsUpdate = true;
        headSizeAttr.needsUpdate = true;
      };

      const drawPings = (now: number) => {
        for (const p of pings) {
          if (!p.busy) continue;
          const t = (now - p.born) / 900;
          if (t >= 1) {
            p.busy = false;
            p.mesh.visible = false;
            continue;
          }
          const s = p.size * (1 + t * 1.8);
          p.mesh.scale.set(s, s, s);
          p.mat.opacity = (1 - t) ** 1.6 * 0.9;
        }
      };

      let raf = 0;
      let last = performance.now();
      let visible = true;
      let tabVisible = !document.hidden;
      const frame = (now: number) => {
        raf = 0;
        if (!visible || !tabVisible) return;
        raf = requestAnimationFrame(frame);
        resize();
        const dt = Math.min(64, Math.max(0, now - last));
        last = now;
        if (!reduce) spin.rotation.y += dt * 0.000022;
        scene.updateMatrixWorld();
        if (!reduce) {
          for (const f of floors) stepFloor(f, now);
          for (let i = 0; i < heat.length; i++) if (heat[i] > 0) heat[i] = Math.max(0, heat[i] - dt / 1400);
          heatAttr.needsUpdate = true;
          drawHeads(now);
          drawPings(now);
        }
        const main = floors[0];
        floorMark.position.copy(main.at).multiplyScalar(1.004);
        floorMark.quaternion.setFromUnitVectors(zAxis, scratchN.copy(main.at).normalize());
        const tag = floorTag?.current;
        if (tag) {
          const [x, y] = screenOf(main.at, w, h);
          const f = facing(main.at);
          tag.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
          tag.dataset.side = x > w - 150 ? 'l' : 'r';
          tag.style.opacity = f > 0.25 ? '1' : '0';
        }
        renderer.render(scene, camera);
      };
      const kick = () => {
        if (!raf && visible && tabVisible) {
          last = performance.now();
          for (const f of floors) if (last - f.started > LAYER_MS * 2) startLayer(f, last);
          raf = requestAnimationFrame(frame);
        }
      };

      if (reduce) {
        const f = floors[0];
        for (const c of f.calls) {
          c.back = takeArc(nodes[c.node], f.at, AIR, 1, 0.85);
          if (c.back) c.back.mat.uniforms.head.value = 1.5;
        }
      }

      const io = new IntersectionObserver(([e]) => {
        visible = e.isIntersecting;
        kick();
      });
      io.observe(el);
      const onVis = () => {
        tabVisible = !document.hidden;
        kick();
      };
      document.addEventListener('visibilitychange', onVis);
      kick();
      el.dataset.ready = '1';

      cleanup = () => {
        cancelAnimationFrame(raf);
        io.disconnect();
        document.removeEventListener('visibilitychange', onVis);
        scene.traverse((o) => {
          const m = o as import('three').Mesh;
          m.geometry?.dispose?.();
          const mat = m.material as import('three').Material | undefined;
          mat?.dispose?.();
        });
        tex.dispose();
        renderer.dispose();
        canvas.remove();
      };
    })();

    return () => {
      gone = true;
      cleanup();
    };
  }, [layout, floorTag]);

  return <div ref={box} className="planet" />;
}
