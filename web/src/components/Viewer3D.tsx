import { Suspense, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Canvas, useLoader, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls, Grid, useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { Boxes, Link2, RotateCcw } from 'lucide-react';
import { api } from '../lib/api';
import type { Joint, Model, Part, Robot, RobotLink } from '../lib/models3d';
import ErrorBoundary from './ErrorBoundary';

type Props = {
  model: Model;
  parts: Part[];
  onNames: (names: string[]) => void;
  onPartLink: (pageId: string) => void;
};

type SelectPart = (part: Part) => void;

function webglAvailable() {
  try { return !!document.createElement('canvas').getContext('webgl2'); }
  catch { return false; }
}

function PreviewCamera() {
  const camera = useThree(s => s.camera);
  const { width, height } = useThree(s => s.size);
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    // Keep the same framing along the short edge when the inspector moves below the scene.
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(21)) * Math.max(1, height / width)));
    camera.updateProjectionMatrix();
  }, [camera, width, height]);
  return null;
}

export default function Viewer3D({ model, parts, onNames, onPartLink }: Props) {
  const [explode, setExplode] = useState(0);
  const [picked, pick] = useState<Part>();
  const [jointValues, setJointValues] = useState<Record<string, number>>({});
  const [glOK] = useState(webglAvailable);
  const [attempt, setAttempt] = useState(0);
  const [file, setFile] = useState<string>();
  const [status, setStatus] = useState('');
  const [loadStep, setLoadStep] = useState(false);
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const inspector = useRef<HTMLElement>(null);
  useEffect(() => {
    if (picked && inspector.current) inspector.current.scrollTop = 0;
  }, [picked]);
  const robot = !Array.isArray(model.parts) ? model.parts : undefined;
  const movable = robot?.joints.filter(j => ['revolute', 'continuous', 'prismatic'].includes(j.type)) ?? [];
  const selected = parts.find(p => p.node === picked?.node) ?? picked;
  const step = model.kind === 'step';
  const preview = glOK && (!step || loadStep);

  // Keep credentials out of renderer URLs, the loader cache and error messages.
  useEffect(() => {
    if (!preview || model.kind === 'urdf') return;
    let cancelled = false;
    let url: string | undefined;
    setFile(undefined);
    setStatus('Loading preview…');
    api.raw('/models/' + model.id + '/file').then(async res => {
      if (!res.ok) throw Error();
      const blob = await res.blob();
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      setFile(url);
      setStatus('');
    }).catch(() => { if (!cancelled) setStatus('Couldn’t download the model.'); });
    return () => {
      cancelled = true;
      if (!url) return;
      if (model.kind === 'gltf') useGLTF.clear(url);
      if (model.kind === 'obj') useLoader.clear(OBJLoader, url);
      if (model.kind === 'stl') useLoader.clear(STLLoader, url);
      URL.revokeObjectURL(url);
    };
  }, [model.id, model.kind, preview, attempt]);

  const retry = <button className="set-btn min-h-11" onClick={() => setAttempt(n => n + 1)}>Retry preview</button>;
  const failed = <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 bg-set-bg p-4 text-center text-sm">
    Couldn’t render this model. Check the file and your browser’s 3D support. {retry}
  </div>;

  return <div className="flex h-full flex-col lg:flex-row" data-viewer3d>
    <div className="relative min-h-40 min-w-0 flex-1 overflow-hidden">
      {!glOK ? <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm">
        <Boxes size={26} aria-hidden className="text-set-dim" />
        <p>3D preview needs WebGL 2.</p>
        <p className="max-w-sm text-set-dim">Enable hardware acceleration or open the model in a different browser.</p>
      </div> : !preview ? <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center text-sm">
        <p className="max-w-md">STEP preview loads the OpenCascade converter from jsDelivr and runs it in your browser.</p>
        <button className="set-btn min-h-11" onClick={() => setLoadStep(true)}>Load STEP preview</button>
      </div> : <ErrorBoundary key={attempt} fallback={failed}>
        <div className="relative h-full outline-offset-[-3px]" tabIndex={0} role="region"
          aria-label="3D preview. Use arrow keys to rotate, plus and minus to zoom, and Home to reset."
          onKeyDown={e => {
            const orbit = controls.current;
            if (!orbit || e.ctrlKey || e.metaKey || e.altKey || e.target !== e.currentTarget) return;
            switch (e.key) {
              case 'ArrowLeft': orbit.setAzimuthalAngle(orbit.getAzimuthalAngle() - 0.2); break;
              case 'ArrowRight': orbit.setAzimuthalAngle(orbit.getAzimuthalAngle() + 0.2); break;
              case 'ArrowUp': orbit.setPolarAngle(orbit.getPolarAngle() - 0.2); break;
              case 'ArrowDown': orbit.setPolarAngle(orbit.getPolarAngle() + 0.2); break;
              case '-': orbit.dollyOut(0.85); break;
              case '=': case '+': orbit.dollyIn(0.85); break;
              case 'Home': orbit.reset(); break;
              default: return;
            }
            e.preventDefault();
            orbit.update();
          }}>
          <Canvas camera={{ position: [2.2, 1.6, 2.6], fov: 42 }} frameloop="demand" dpr={[1, 2]}>
            <PreviewCamera />
            <color attach="background" args={['#161b22']} />
            <hemisphereLight args={['#f2f7ff', '#bf9b85', 1.3]} />
            <directionalLight position={[3, 5, 2]} intensity={2.15} />
            <directionalLight position={[-2, 3, -4]} intensity={1.45} color="#bad7ff" />
            <Grid position={[0, -0.61, 0]} infiniteGrid cellSize={0.25} sectionSize={1} fadeDistance={12} sectionColor="#485364" cellColor="#2f3743" />
            <Suspense fallback={null}>
              {robot ? <UrdfScene parts={robot} jointValues={jointValues} onSelect={pick} selected={selected?.node} />
                : !file ? null
                : step ? <StepScene url={file} onStatus={setStatus} />
                : model.kind === 'stl' || model.kind === 'obj'
                  ? <MeshScene url={file} kind={model.kind} name={model.name} onNames={onNames} onSelect={pick} />
                  : <GltfScene url={file} explode={explode} onNames={onNames} onSelect={pick} />}
            </Suspense>
            <OrbitControls ref={controls} makeDefault />
          </Canvas>
          {status && <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-set-bg/90 p-4 text-center text-sm">
            <p role="status">{status}</p>
            {status.startsWith('Couldn’t') && retry}
          </div>}
          {model.kind === 'gltf' && file && <label className="absolute left-3 top-3 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-lg bg-set-panel px-3 text-xs">
            Explode <input type="range" min={0} max={1} step={0.01} value={explode}
              onChange={e => setExplode(Number(e.target.value))} className="h-11 min-w-0 accent-set-accent" />
            <span className="w-8 tabular-nums">{Math.round(explode * 100)}%</span>
          </label>}
          <button className="set-btn absolute bottom-3 right-3 grid size-11 place-items-center p-0"
            title="Reset view" aria-label="Reset view" onClick={() => controls.current?.reset()}><RotateCcw size={16} aria-hidden /></button>
        </div>
      </ErrorBoundary>}
    </div>
    {(parts.length > 0 || selected || movable.length > 0) && <aside ref={inspector} aria-label="Parts and joints"
      className="shrink-0 overflow-y-auto border-set-border bg-set-panel px-4 py-3 text-sm max-lg:max-h-[46%] max-lg:border-t lg:w-72 lg:border-l">
      {selected && <div className="mb-3 border-b border-set-border pb-3">
        <h2 className="break-words font-semibold">{selected.name || selected.node}</h2>
        {selected.linkedPageId ? <button className="mt-1 inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline"
          onClick={() => onPartLink(selected.linkedPageId!)}><Link2 size={15} aria-hidden /> Open linked page</button>
          : <p className="mt-1 text-set-dim">No linked page</p>}
        <button className="set-btn mt-2 min-h-11 w-full text-sm" onClick={() => {
          const detail = 'Explain the part “' + (selected.name || selected.node) + '” in the model “' + model.name + '”. Cite relevant sources if available.';
          window.dispatchEvent(new CustomEvent('set:ask-copilot', { detail }));
        }}>Ask AI about this part</button>
      </div>}
      {movable.length > 0 && <section className="mb-3 border-b border-set-border pb-1">
        <header className="flex items-center justify-between">
          <h2 className="font-semibold">Joints</h2>
          <button className="set-btn-ghost -mr-2 min-h-11 text-xs" onClick={() => setJointValues({})}>Reset joints</button>
        </header>
        {movable.map(j => {
          const min = Number(j.limit?.lower ?? -Math.PI);
          const max = Number(j.limit?.upper ?? Math.PI);
          const value = jointValues[j.name] ?? Math.min(max, Math.max(0, min));
          const reading = value.toFixed(2) + (j.type === 'prismatic' ? ' m' : ' rad');
          return <label key={j.name} className="block">
            <span className="flex items-center justify-between gap-2">
              <span className="min-w-0 break-words">{j.name}</span>
              <span aria-hidden className="shrink-0 tabular-nums text-set-dim">{reading}</span>
            </span>
            <input type="range" min={min} max={max} step={0.01} aria-valuetext={reading} value={value}
              onChange={e => setJointValues({ ...jointValues, [j.name]: Number(e.target.value) })}
              className="h-11 w-full accent-set-accent" />
          </label>;
        })}
      </section>}
      <h2 className="mb-2 font-semibold">Parts · {parts.length}</h2>
      {parts.map(part => <button key={part.node} aria-pressed={selected?.node === part.node}
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left hover:bg-set-panel2 aria-pressed:bg-set-accent/10 aria-pressed:text-set-accent"
        onClick={() => pick(part)}>
        <span className="min-w-0 break-words">{part.name || part.node}</span>
        {part.linkedPageId && <Link2 size={15} aria-label="Linked" className="shrink-0" />}
      </button>)}
    </aside>}
  </div>;
}

type MeshProps = { url: string; onNames: Props['onNames']; onSelect: SelectPart };

function fitObject(group: THREE.Group) {
  const box = new THREE.Box3().setFromObject(group);
  const scale = 2.5 / (box.getSize(new THREE.Vector3()).length() || 1);
  group.position.sub(box.getCenter(new THREE.Vector3())).multiplyScalar(scale);
  group.scale.multiplyScalar(scale);
}

function useMeshNames(group: THREE.Group, onNames: Props['onNames']) {
  useEffect(() => {
    const names = new Set<string>();
    group.traverse(o => {
      if (o instanceof THREE.Mesh && o.name) names.add(o.name);
    });
    onNames([...names]);
  }, [group, onNames]);
}

function GltfScene({ url, explode, onNames, onSelect }: MeshProps & { explode: number }) {
  const { scene } = useGLTF(url);
  const invalidate = useThree(s => s.invalidate);
  const group = useMemo(() => {
    const root = new THREE.Group();
    root.add(scene.clone(true));
    fitObject(root);
    let index = 0;
    root.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      if (!o.name) o.name = o.parent?.name || 'Part ' + ++index;
      const offset = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).normalize();
      const parent = o.parent!;
      const origin = parent.worldToLocal(new THREE.Vector3());
      o.userData.explodeDir = parent.worldToLocal(offset).sub(origin);
      o.userData.originalPosition = o.position.clone();
    });
    return root;
  }, [scene]);
  useMeshNames(group, onNames);
  useEffect(() => {
    group.traverse(o => {
      if (o instanceof THREE.Mesh) o.position.copy(o.userData.originalPosition).addScaledVector(o.userData.explodeDir, explode * 0.55);
    });
    invalidate();
  }, [group, explode, invalidate]);
  return <primitive object={group} onClick={(e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect({ node: e.object.name });
  }} />;
}

const parseXYZ = (s?: string) => (s ?? '0 0 0').trim().split(/\s+/).map(Number).slice(0, 3) as [number, number, number];
const urdfColor = (rgba?: string) => (rgba ? `#${rgba.trim().split(/\s+/).slice(0, 3).map((v) => Math.round(Number(v) * 255).toString(16).padStart(2, '0')).join('')}` : '#9aa4bb');

function UrdfScene({ parts, jointValues, onSelect, selected }: {
  parts: Robot; jointValues: Record<string, number>; onSelect: SelectPart; selected?: string;
}) {
  const { byName, children, roots } = useMemo(() => {
    const byName = new Map(parts.links.map(link => [link.name, link]));
    const children = new Map<string, Joint[]>();
    const attached = new Set<string>();
    for (const joint of parts.joints) {
      if (!byName.has(joint.parent) || attached.has(joint.child)) continue;
      const list = children.get(joint.parent) ?? [];
      list.push(joint);
      children.set(joint.parent, list);
      attached.add(joint.child);
    }
    return { byName, children, roots: parts.links.filter(link => !attached.has(link.name)) };
  }, [parts]);

  function part(link: RobotLink, joint?: Joint): React.ReactNode {
    const vis = link.visual;
    const geo = vis?.geometry;
    const axis = new THREE.Vector3(...parseXYZ(joint?.axis ?? '1 0 0')).normalize();
    const value = joint ? jointValues[joint.name] ??
      Math.max(Number(joint.limit?.lower ?? -Infinity), Math.min(0, Number(joint.limit?.upper ?? Infinity))) : 0;
    const rotation = new THREE.Quaternion();
    if (joint?.type === 'revolute' || joint?.type === 'continuous') rotation.setFromAxisAngle(axis, value);
    const distance = joint?.type === 'prismatic' ? value : 0;
    return <group key={link.name} position={parseXYZ(joint?.origin?.xyz)}
      rotation={new THREE.Euler(...parseXYZ(joint?.origin?.rpy), 'ZYX')}>
      <group position={axis.multiplyScalar(distance)} quaternion={rotation}>
        {vis && geo && <group position={parseXYZ(vis.origin?.xyz)} rotation={new THREE.Euler(...parseXYZ(vis.origin?.rpy), 'ZYX')}>
          <mesh rotation-x={geo.type === 'cylinder' ? Math.PI / 2 : 0}
            onClick={e => { e.stopPropagation(); onSelect({ node: link.name }); }}>
            {geo.type === 'box' ? <boxGeometry args={parseXYZ(geo.size)} />
              : geo.type === 'cylinder'
                ? <cylinderGeometry args={[Number(geo.radius ?? 0.05), Number(geo.radius ?? 0.05), Number(geo.length ?? 0.1), 32]} />
                : <sphereGeometry args={[Number(geo.radius ?? 0.05), 32, 32]} />}
            <meshStandardMaterial color={urdfColor(vis.material?.color)} metalness={0.18} roughness={0.48}
              emissive={selected === link.name ? '#75330b' : '#000000'} />
          </mesh>
        </group>}
        {children.get(link.name)?.map(child => {
          const target = byName.get(child.child);
          return target && part(target, child);
        })}
      </group>
    </group>;
  }

  // URDF uses Z up. Keep the joint transform local to its parent frame.
  return <group position={[0, -0.6, 0]} rotation-x={-Math.PI / 2}>{roots.map(link => part(link))}</group>;
}

function MeshScene({ url, kind, name, onSelect, onNames }: MeshProps & { kind: 'stl' | 'obj'; name: string }) {
  const geometry = useLoader(kind === 'stl' ? STLLoader : OBJLoader, url);
  const group = useMemo(() => {
    const root = new THREE.Group();
    if (geometry instanceof THREE.BufferGeometry) {
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#9fb2d8', metalness: 0.3, roughness: 0.5 }));
      mesh.name = name;
      root.add(mesh);
    } else {
      root.add((geometry as THREE.Group).clone(true));
      root.traverse(o => { if (o instanceof THREE.Mesh && !o.name) o.name = name; });
    }
    fitObject(root);
    return root;
  }, [geometry, name]);
  useMeshNames(group, onNames);
  return <primitive object={group} onClick={(e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect({ node: e.object.name });
  }} />;
}

/* ---------------- STEP (CAD) via occt-import-js WASM ---------------- */

function StepScene({ url, onStatus }: { url: string; onStatus: (message: string) => void }) {
  const [group, setGroup] = useState<THREE.Group | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // occt-import-js is a WASM build of OpenCascade — load it on demand from a CDN
        onStatus('Loading OpenCascade…');
        await new Promise<void>((resolve, reject) => {
          if ((window as any).occtimportjs) return resolve();
          const script = document.createElement('script');
          script.src = 'https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/occt-import-js.js';
          script.onload = () => resolve();
          script.onerror = () => reject(new Error('CDN unavailable'));
          document.head.appendChild(script);
        });
        const occt = await (window as any).occtimportjs();
        if (cancelled) return;
        onStatus('Reading STEP file…');
        const res = await fetch(url);
        const buf = new Uint8Array(await res.arrayBuffer());
        const result = occt.ReadStepFile(buf, null);
        if (cancelled) return;
        const g = new THREE.Group();
        for (const m of result.meshes) {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
          if (m.attributes.normal) geo.setAttribute('normal', new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
          if (m.index) geo.setIndex(new THREE.BufferAttribute(new Uint32Array(m.index.array), 1));
          geo.computeVertexNormals();
          const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#a8b6d8', metalness: 0.35, roughness: 0.4 }));
          mesh.castShadow = true;
          g.add(mesh);
        }
        if (!g.children.length) throw Error();
        fitObject(g);
        setGroup(g);
        onStatus('');
      } catch {
        if (!cancelled) onStatus('Couldn’t open the STEP file. Check the file and the connection to jsDelivr.');
      }
    })();
    return () => { cancelled = true; };
  }, [url, onStatus]);

  return group ? <primitive object={group} /> : null;
}
