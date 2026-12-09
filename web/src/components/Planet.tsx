'use client';

import { useEffect, useRef } from 'react';
import { GLM } from '@/lib/glm';
import { spectrumHex } from '@/lib/spectrum';

/* Earth from orbit (NASA Blue Marble by day, Black Marble by night), turning under a fixed sun so the terminator sweeps
 * across it. Holders sit where the city lights are. Each floor is someone's laptop running GLM-5.2: at every one of the
 * 75 expert layers it sends one 12 KB vector to the 8 seats the router picked and waits for 8 answers back, then moves
 * out a layer. A 12 KB vector is nine full-size packets, and that is what travels down each link. One floor is followed
 * and reported through onTelemetry; a few others run behind it. Routing is illustrative in GLM-5.2's exact shape. No
 * pointer following; with reduced motion it holds one frame. */

export type Telemetry = {
  token: number;
  layer: number;
  phase: 'out' | 'back';
  experts: number[];
  calledThisToken: number;
  lat: number;
  lon: number;
};

type Props = {
  layout: 'wide' | 'narrow' | 'horizon';
  onTelemetry?: (t: Telemetry) => void;
  floorTag?: React.RefObject<HTMLDivElement | null>;
};

const OUT_MS = 1200;
const HOLD_MS = 500;
const BACK_MS = 1200;
const GAP_MS = 500;
export const LAYER_MS = OUT_MS + HOLD_MS + BACK_MS + GAP_MS;
export const SLOWDOWN = Math.round(LAYER_MS / 20);
export const PACKET_PAYLOAD = 1448;
export const PACKETS = Math.ceil((GLM.hidden * 2) / PACKET_PAYLOAD);

const deg = Math.PI / 180;
const AIR = 0x6c9bff;
const lonT = (x: number, z: number) => Math.abs(((Math.atan2(z, x) / (2 * Math.PI) + 0.5) % 1) * 2 - 1);
const hueOf = (v: { x: number; z: number }) => spectrumHex(lonT(v.x, v.z));
const OUT = 0xe9eef6;
const NODE_COUNT = 1600;
const BACKGROUND_FLOORS = 3;
const PACKET_SPACING = 0.03;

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

const loadImage = async (src: string) => {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  await img.decode();
  return img;
};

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
      const bgFloors = layout === 'horizon' ? 5 : BACKGROUND_FLOORS;
      const spin = new THREE.Group();
      spin.rotation.y = 2.35;
      world.add(spin);

      const point = (lat: number, lon: number, r = 1) => {
        const phi = (lon + 180) * deg;
        const theta = (90 - lat) * deg;
        return new THREE.Vector3(-r * Math.cos(phi) * Math.sin(theta), r * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta));
      };

      const small = window.innerWidth < 900;
      let nightImg: HTMLImageElement, dayImg: HTMLImageElement;
      try {
        [nightImg, dayImg] = await Promise.all([
          loadImage(small ? '/earth/earth-night-2k.webp' : '/earth/earth-night-4k.webp'),
          loadImage(small ? '/earth/earth-day-2k.webp' : '/earth/earth-day-hi.webp'),
        ]);
      } catch {
        el.dataset.failed = '1';
        renderer.dispose();
        canvas.remove();
        return;
      }
      if (gone) return;
      const texture = (img: HTMLImageElement) => {
        const t = new THREE.Texture(img);
        t.colorSpace = THREE.NoColorSpace;
        t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        t.needsUpdate = true;
        return t;
      };
      const nightTex = texture(nightImg);
      const dayTex = texture(dayImg);

      const sun = (layout === 'wide' ? new THREE.Vector3(0.46, 0.6, -0.66)
        : layout === 'narrow' ? new THREE.Vector3(0.38, 0.66, -0.64)
        : new THREE.Vector3(0.42, 0.34, -0.84)).normalize();

      const surfaceVertex = `
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main(){
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vV = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`;

      const earth = new THREE.Mesh(
        new THREE.SphereGeometry(1, 160, 120),
        new THREE.ShaderMaterial({
          uniforms: { night: { value: nightTex }, day: { value: dayTex }, sun: { value: sun } },
          vertexShader: surfaceVertex,
          fragmentShader: `
            uniform sampler2D night; uniform sampler2D day; uniform vec3 sun;
            varying vec2 vUv; varying vec3 vN; varying vec3 vV;
            void main(){
              vec3 n = normalize(vN); vec3 v = normalize(vV);
              float ndl = dot(n, sun);
              float facing = max(dot(n, v), 0.0);

              vec3 c = texture2D(night, vUv).rgb;
              float lum = dot(c, vec3(0.299, 0.587, 0.114));
              float warm = smoothstep(0.04, 0.2, c.r - c.b * 0.7);
              vec3 land = vec3(pow(lum, 0.92)) * vec3(0.72, 0.82, 1.0) * 0.95;
              land *= 0.55 + 0.45 * smoothstep(0.0, 0.45, facing);
              vec3 city = min(vec3(1.0), c * vec3(1.85, 1.3, 0.78) * 2.6);
              vec3 nightCol = mix(land, city, warm);

              vec3 d = texture2D(day, vUv).rgb;
              float dl = dot(d, vec3(0.299, 0.587, 0.114));
              d = mix(vec3(dl), d, 0.8) * vec3(0.92, 0.97, 1.05);
              float ocean = smoothstep(0.03, 0.14, d.b - d.r);
              vec3 h = normalize(sun + v);
              float spec = pow(max(dot(n, h), 0.0), 80.0) * ocean;
              vec3 dayCol = d * (0.04 + 1.0 * max(ndl, 0.0)) + vec3(1.0, 0.9, 0.76) * spec * 0.5;

              float dayAmt = smoothstep(-0.03, 0.16, ndl);
              vec3 col = mix(nightCol, dayCol, dayAmt);
              float dusk = smoothstep(-0.1, 0.0, ndl) * (1.0 - smoothstep(0.0, 0.1, ndl));
              col += vec3(1.0, 0.5, 0.22) * dusk * 0.07;

              float rim = pow(1.0 - facing, 3.2);
              float twilight = smoothstep(-0.14, 0.0, ndl) * (1.0 - smoothstep(0.0, 0.16, ndl));
              vec3 sky = mix(vec3(0.5, 0.72, 1.0) * smoothstep(-0.05, 0.25, ndl), vec3(1.0, 0.56, 0.3), twilight);
              col += (sky * 0.62 + vec3(0.32, 0.46, 0.7) * 0.14) * rim;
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
            uniforms: { sun: { value: sun } },
            vertexShader: surfaceVertex,
            fragmentShader: frag,
          }),
        );
      world.add(
        shell(
          1.075,
          `uniform vec3 sun; varying vec3 vN; varying vec3 vV;
           void main(){
             float d = clamp(-dot(vN, vV), 0.0, 1.0);
             float halo = pow(smoothstep(0.0, 0.37, d), 2.2);
             float s = dot(vN, sun);
             float lit = smoothstep(-0.3, 0.5, s);
             float twilight = smoothstep(-0.3, -0.02, s) * (1.0 - smoothstep(-0.02, 0.3, s));
             vec3 col = mix(vec3(0.34, 0.5, 0.78), vec3(0.46, 0.7, 1.0), lit);
             col = mix(col, vec3(1.0, 0.6, 0.34), twilight * 0.7);
             gl_FragColor = vec4(col, halo * (0.1 + 0.5 * lit + 0.12 * twilight));
           }`,
          THREE.BackSide,
        ),
      );
      world.add(
        shell(
          1.016,
          `uniform vec3 sun; varying vec3 vN; varying vec3 vV;
           void main(){
             float rim = 1.0 - max(dot(vN, vV), 0.0);
             float band = smoothstep(0.86, 0.995, rim) * (1.0 - smoothstep(0.995, 1.0, rim));
             float night = 1.0 - smoothstep(-0.2, 0.2, dot(vN, sun));
             gl_FragColor = vec4(vec3(0.58, 0.94, 0.69), band * night * 0.5);
           }`,
          THREE.FrontSide,
        ),
      );

      const rand = seeded(19200);
      const coords = cityNodes(nightImg, NODE_COUNT, rand);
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
        uniforms: { px: { value: dpr }, sun: { value: sun } },
        vertexShader: `
          attribute float heat; uniform float px; uniform vec3 sun; varying float vHeat; varying float vFace; varying float vSun; varying float vLon;
          void main(){
            vHeat = heat;
            vLon = abs(fract(atan(position.z, position.x) / 6.2831853 + 0.5) * 2.0 - 1.0);
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vec3 n = normalize(wp.xyz - (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz);
            vFace = dot(n, normalize(cameraPosition - wp.xyz));
            vSun = dot(n, sun);
            gl_PointSize = px * (1.6 + heat * 3.4);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }`,
        fragmentShader: `
          varying float vHeat; varying float vFace; varying float vSun; varying float vLon;
          vec3 sp(float t){
            vec3 a = vec3(0.604, 0.42, 1.0), b = vec3(0.357, 0.486, 1.0), c = vec3(0.133, 0.71, 0.925), d = vec3(0.247, 0.878, 0.643);
            if (t < 0.34) return mix(a, b, t / 0.34);
            if (t < 0.67) return mix(b, c, (t - 0.34) / 0.33);
            return mix(c, d, (t - 0.67) / 0.33);
          }
          void main(){
            if (vFace < 0.02) discard;
            vec2 d = gl_PointCoord - 0.5;
            float r = length(d);
            if (r > 0.5) discard;
            vec3 base = vec3(0.86, 0.9, 0.97);
            vec3 col = mix(base, sp(vLon), vHeat);
            float day = smoothstep(-0.05, 0.25, vSun) * (1.0 - vHeat);
            float a = (0.34 + 0.66 * vHeat) * smoothstep(0.5, 0.18, r) * smoothstep(0.02, 0.3, vFace) * (1.0 - 0.6 * day);
            gl_FragColor = vec4(col, a);
          }`,
      });
      spin.add(new THREE.Points(nodeGeo, nodeMat));

      const zAxis = new THREE.Vector3(0, 0, 1);
      const scratchN = new THREE.Vector3();
      type Arc = { line: import('three').Mesh; mat: import('three').ShaderMaterial; pts: import('three').Vector3[]; busy: boolean; tail: number };
      const ARC_PTS = 72;
      const res = new THREE.Vector2(1, 1);
      const arcMat = () =>
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          uniforms: {
            head: { value: 0 }, tail: { value: 0.3 }, link: { value: 1 }, count: { value: PACKETS },
            color: { value: new THREE.Color(OUT) }, alpha: { value: 1 }, width: { value: 1 }, res: { value: res },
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
            uniform float head; uniform float tail; uniform float link; uniform float count;
            uniform vec3 color; uniform float alpha; varying float vT;
            void main(){
              if (vT > head) discard;
              float a = link * 0.085;
              float u = (head - vT) / tail;
              if (u < 1.0) {
                float cell = fract(u * count);
                float dash = smoothstep(0.0, 0.1, cell) * (1.0 - smoothstep(0.46, 0.56, cell));
                a = max(a, dash * (1.0 - 0.45 * u));
              }
              if (a < 0.004) discard;
              gl_FragColor = vec4(color, a * alpha);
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
      for (let i = 0; i < GLM.topK * 2 * (bgFloors + 1) + 8; i++) {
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
        arcs.push({ line, mat, pts: Array.from({ length: ARC_PTS }, () => new THREE.Vector3()), busy: false, tail: 0.3 });
      }
      const va = new THREE.Vector3(), vb = new THREE.Vector3();
      const takeArc = (a: import('three').Vector3, b: import('three').Vector3, color: number, alpha: number, width: number): Arc | null => {
        const arc = arcs.find((x) => !x.busy);
        if (!arc) return null;
        arc.busy = true;
        const angle = a.angleTo(b);
        const lift = 0.05 + 0.42 * (angle / Math.PI);
        va.copy(a).normalize();
        vb.copy(b).normalize();
        const s = Math.sin(angle);
        let len = 0;
        for (let i = 0; i < ARC_PTS; i++) {
          const t = i / (ARC_PTS - 1);
          const v = arc.pts[i];
          if (s < 1e-6) v.copy(va);
          else v.copy(va).multiplyScalar(Math.sin((1 - t) * angle) / s).addScaledVector(vb, Math.sin(t * angle) / s);
          v.normalize().multiplyScalar(1.004 + lift * Math.sin(Math.PI * t));
          if (i) len += v.distanceTo(arc.pts[i - 1]);
        }
        arc.tail = Math.min(0.85, (PACKETS * PACKET_SPACING) / Math.max(1e-3, len));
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
        const u = arc.mat.uniforms;
        u.color.value.setHex(color);
        u.alpha.value = alpha;
        u.width.value = width * dpr;
        u.tail.value = arc.tail;
        u.head.value = 0;
        u.link.value = 1;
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
              float halo = smoothstep(0.5, 0.1, r) * 0.3;
              gl_FragColor = vec4(mix(vC, vec3(1.0), core * 0.6), core + halo);
            }`,
        }),
      );
      heads.frustumCulled = false;
      spin.add(heads);

      type Ping = { mesh: import('three').Mesh; mat: import('three').MeshBasicMaterial; born: number; busy: boolean; size: number };
      const ringGeo = new THREE.RingGeometry(0.0072, 0.0084, 48);
      const pings: Ping[] = Array.from({ length: 64 }, () => {
        const mat = new THREE.MeshBasicMaterial({ color: AIR, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
        const mesh = new THREE.Mesh(ringGeo, mat);
        mesh.visible = false;
        spin.add(mesh);
        return { mesh, mat, born: 0, busy: false, size: 1 };
      });
      const PING_MS = 1500;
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

      type Call = { node: number; out: Arc | null; back: Arc | null; arrived: boolean };
      type Floor = { main: boolean; node: number; at: import('three').Vector3; token: number; layer: number; started: number; calls: Call[]; experts: number[]; alpha: number; idle: number };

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

      const spot = layout === 'wide' ? { x: 0.7, y: 0.5, top: 0, bottom: 0.72, face: 0.45 }
        : layout === 'narrow' ? { x: 0.45, y: 0.45, top: 0.1, bottom: 0.72, face: 0.45 }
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
          if (x < 40 || x > w - 200 || y < Math.max(layout === 'horizon' ? 0 : 90, h * spot.top) || y > h * spot.bottom) continue;
          const sc = f * 0.6 - Math.abs(x / w - preferX) * 1.5 - Math.abs(y / h - preferY) * 1.5 + rand() * 0.2;
          if (sc > score) {
            score = sc;
            best = i;
          }
        }
        return best;
      };
      const placeFloor = (f: Floor, node: number) => {
        f.node = node;
        f.at = nodes[node].clone();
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
            const span = floor.main ? ang > 0.16 && ang < 0.75 : ang > 0.12 && ang < 0.9;
            const sc = (floor.main ? (face > 0.25 ? face : -2) : face > -0.05 ? 0 : -2) + (span ? 0.6 : -1.5) + rand() * 0.6;
            if (sc > best) {
              best = sc;
              node = i;
            }
          }
          chosen.add(node);
          return { node, out: null, back: null, arrived: false };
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

      const report = (f: Floor, phase: Telemetry['phase']) => {
        const [lat, lon] = coords[f.node] ?? [0, 0];
        tele.current?.({
          token: f.token, layer: f.layer, phase, experts: f.experts, lat, lon,
          calledThisToken: (phase === 'out' ? f.layer : f.layer + 1) * GLM.topK,
        });
      };
      const startLayer = (f: Floor, now: number) => {
        for (const c of f.calls) {
          freeArc(c.out);
          freeArc(c.back);
        }
        f.started = now;
        pickSeats(f);
        if (f.main) {
          ping(f.at, now, 0xffffff, 1.6);
          report(f, 'out');
        }
      };
      const newFloor = (main: boolean, now: number): Floor => {
        const f: Floor = { main, node: 0, at: new THREE.Vector3(), token: 1, layer: 0, started: now, calls: [], experts: [], alpha: main ? 1 : 0.34, idle: 0 };
        placeFloor(f, main ? pickFloorSpot(spot.x, w, h, spot.y) : pickFloorSpot(rand(), w, h, spot.top + rand() * (spot.bottom - spot.top)));
        startLayer(f, now);
        return f;
      };

      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const born = performance.now();
      floors.push(newFloor(true, born));
      for (let i = 0; i < bgFloors; i++) {
        const f = newFloor(false, born - rand() * LAYER_MS * 3);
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
            if (!f.main && facing(f.at) < 0.15) placeFloor(f, pickFloorSpot(rand(), w, h, spot.top + rand() * (spot.bottom - spot.top)));
            if (f.main && facing(f.at) < spot.face) placeFloor(f, pickFloorSpot(spot.x, w, h, spot.y));
          }
          startLayer(f, f.started + LAYER_MS);
          age = now - f.started;
        }
        const width = f.main ? 1.35 : 0.7;
        const back = (age - OUT_MS - HOLD_MS) / BACK_MS;
        for (const c of f.calls) {
          const to = nodes[c.node];
          if (!c.out) c.out = takeArc(f.at, to, OUT, f.alpha, width);
          if (c.out) {
            const u = c.out.mat.uniforms;
            u.head.value = Math.min(1, age / OUT_MS) * (1 + c.out.tail);
            u.link.value = back <= 0 ? 1 : Math.max(0, 1 - back / 0.35);
          }
          if (age >= OUT_MS && !c.arrived) {
            c.arrived = true;
            heat[c.node] = 1;
            if (f.main || rand() < 0.35) ping(to, now, hueOf(to), f.main ? 1.4 : 1);
          }
          if (back > 0) {
            if (!c.back) c.back = takeArc(to, f.at, hueOf(to), f.alpha, width);
            if (c.back) {
              const u = c.back.mat.uniforms;
              u.head.value = Math.min(1, back) * (1 + c.back.tail);
              u.link.value = back <= 1 ? 1 : Math.max(0, 1 - ((back - 1) * BACK_MS) / GAP_MS);
            }
          }
        }
        if (f.main && back > 0 && !f.idle) {
          f.idle = 1;
          report(f, 'back');
        }
        if (back <= 0) f.idle = 0;
      };

      const outCol = new THREE.Color(OUT);
      const drawHeads = () => {
        let k = 0;
        for (const f of floors) {
          for (const c of f.calls) {
            for (const arc of [c.out, c.back]) {
              if (!arc || k >= HEADS) continue;
              const head = arc.mat.uniforms.head.value as number;
              if (head <= 0 || head >= 1) continue;
              along(arc, head, scratch);
              headPos[k * 3] = scratch.x;
              headPos[k * 3 + 1] = scratch.y;
              headPos[k * 3 + 2] = scratch.z;
              const col = arc === c.out ? outCol : (arc.mat.uniforms.color.value as import('three').Color);
              headCol[k * 3] = col.r;
              headCol[k * 3 + 1] = col.g;
              headCol[k * 3 + 2] = col.b;
              headSize[k] = f.main ? 8 : 4.5;
              k++;
            }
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
          const t = (now - p.born) / PING_MS;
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
        if (!reduce) spin.rotation.y += dt * 0.000016;
        scene.updateMatrixWorld();
        if (!reduce) {
          for (const f of floors) stepFloor(f, now);
          for (let i = 0; i < heat.length; i++) if (heat[i] > 0) heat[i] = Math.max(0, heat[i] - dt / 2600);
          heatAttr.needsUpdate = true;
          drawHeads();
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
          tag.dataset.side = x > w - 230 ? 'l' : 'r';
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
          c.back = takeArc(nodes[c.node], f.at, hueOf(nodes[c.node]), 1, 1.35);
          if (c.back) c.back.mat.uniforms.head.value = 1 + c.back.tail * 0.5;
        }
        report(f, 'back');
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
        nightTex.dispose();
        dayTex.dispose();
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
