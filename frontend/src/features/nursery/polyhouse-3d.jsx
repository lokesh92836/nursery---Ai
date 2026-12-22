"use client";

import { useEffect, useRef, useState } from "react";

const TILE_SIZE = 256;
function mercator(point, zoom) { const size = TILE_SIZE * 2 ** zoom, sine = Math.sin(point.lat * Math.PI / 180); return { x: (point.lng + 180) / 360 * size, y: (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * size }; }
function contains(points, x, y) { let inside = false; for (let i = 0, j = points.length - 1; i < points.length; j = i++) { const a = points[i], b = points[j]; if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside; } return inside; }
function imageTile(url) { return new Promise(resolve => { const image = new Image(); image.crossOrigin = "anonymous"; image.onload = () => resolve(image); image.onerror = () => resolve(null); image.src = url; }); }
async function satelliteTexture(THREE, corners) {
  let zoom = 19, points, minX, minY, maxX, maxY;
  do { points = corners.map(p => mercator(p, zoom)); minX = Math.floor(Math.min(...points.map(p => p.x)) / TILE_SIZE); maxX = Math.floor(Math.max(...points.map(p => p.x)) / TILE_SIZE); minY = Math.floor(Math.min(...points.map(p => p.y)) / TILE_SIZE); maxY = Math.floor(Math.max(...points.map(p => p.y)) / TILE_SIZE); if ((maxX - minX + 1) * (maxY - minY + 1) <= 16) break; zoom--; } while (zoom > 2);
  if ((maxX - minX + 1) * (maxY - minY + 1) > 16) return null;
  const canvas = document.createElement("canvas"); canvas.width = (maxX - minX + 1) * TILE_SIZE; canvas.height = (maxY - minY + 1) * TILE_SIZE;
  const ctx = canvas.getContext("2d"); if (!ctx) return null;
  const jobs = []; for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) { const xx = ((x % 2 ** zoom) + 2 ** zoom) % 2 ** zoom; jobs.push(imageTile(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${xx}`).then(image => { if (image) ctx.drawImage(image, (x - minX) * TILE_SIZE, (y - minY) * TILE_SIZE); return !!image; })); }
  const loaded = await Promise.all(jobs); if (!loaded.every(Boolean)) return null;
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, bounds: { minX: minX * TILE_SIZE, minY: minY * TILE_SIZE, width: canvas.width, height: canvas.height }, zoom };
}
export function Polyhouse3D({ space, batches, structure, lowBandwidth = false }) {
  const mount = useRef(null);
  const modelControls = useRef({ doorOpen: false, coverOpen: false });
  const [doorOpen, setDoorOpen] = useState(false), [coverOpen, setCoverOpen] = useState(false);
  modelControls.current = { doorOpen, coverOpen };
  const [error, setError] = useState(""), [imagery, setImagery] = useState("loading"), [modelCount, setModelCount] = useState(0);
  useEffect(() => {
    let cancelled = false, cleanup = () => {};
    async function start() {
      try {
        const THREE = await import("three");
        const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
        if (cancelled || !mount.current) return;
        const host = mount.current, corners = structure?.corners?.length >= 3 ? structure.corners : null;
        const scene = new THREE.Scene(); scene.background = new THREE.Color("#edf6ee");
        const camera = new THREE.PerspectiveCamera(40, host.clientWidth / 360, 0.1, 100); camera.position.set(19, 16, 23);
        const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); renderer.setSize(host.clientWidth, 360); host.appendChild(renderer.domElement);
        const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.target.set(0, 1, 0); controls.minDistance = 8; controls.maxDistance = 45; controls.maxPolarAngle = Math.PI / 2.05;
        scene.add(new THREE.HemisphereLight(0xffffff, 0x718b6d, 2)); const light = new THREE.DirectionalLight(0xffffff, 2); light.position.set(5, 12, 7); scene.add(light);
        const addBox = (w, h, d, color, x, y, z) => { const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.75 })); mesh.position.set(x,y,z); scene.add(mesh); };
        const center = corners ? { lat: corners.reduce((s,p) => s + p.lat, 0) / corners.length, lng: corners.reduce((s,p) => s + p.lng, 0) / corners.length } : null;
        const raw = corners ? corners.map(p => ({ x: (p.lng - center.lng) * Math.cos(center.lat * Math.PI / 180), y: p.lat - center.lat })) : [{x:-1,y:-0.7},{x:1,y:-0.7},{x:1,y:0.7},{x:-1,y:0.7}];
        const xs = raw.map(p => p.x), ys = raw.map(p => p.y); const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 0.000001); const polygon = raw.map(p => ({ x: p.x * 12 / extent, y: p.y * 12 / extent }));
        const shape = new THREE.Shape(); polygon.forEach((p,i) => i ? shape.lineTo(p.x,p.y) : shape.moveTo(p.x,p.y)); shape.closePath();
        const geometry = new THREE.ShapeGeometry(shape); const material = new THREE.MeshStandardMaterial({ color: "#d5dfca", side: THREE.DoubleSide }); const floor = new THREE.Mesh(geometry, material); floor.rotation.x = -Math.PI / 2; scene.add(floor);
        const frame = new THREE.LineBasicMaterial({ color: "#5b776b" });
        const bottom = polygon.map(p => new THREE.Vector3(p.x, 0.06, -p.y)); bottom.push(bottom[0].clone());
        const top = polygon.map(p => new THREE.Vector3(p.x, 2.6, -p.y)); top.push(top[0].clone());
        for (const ring of [bottom, top]) scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring), frame));
        polygon.forEach(p => scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p.x, 0.06, -p.y), new THREE.Vector3(p.x, 2.6, -p.y)]), frame)));
        // Model a translucent arched cover over the marked footprint. The roof is
        // subdivided from the triangulated polygon so concave outlines stay clipped.
        let longest = { x: 1, y: 0, length: 0 };
        polygon.forEach((point, i) => { const next = polygon[(i + 1) % polygon.length], dx = next.x - point.x, dy = next.y - point.y, length = Math.hypot(dx, dy); if (length > longest.length) longest = { x: dx / length, y: dy / length, length }; });
        const across = { x: -longest.y, y: longest.x };
        const offsets = polygon.map(point => point.x * across.x + point.y * across.y);
        const middle = (Math.min(...offsets) + Math.max(...offsets)) / 2;
        const halfWidth = Math.max((Math.max(...offsets) - Math.min(...offsets)) / 2, 0.001);
        const roofHeight = (x, y) => 2.6 + 1.8 * Math.sqrt(Math.max(0, 1 - Math.min(1, Math.abs((x * across.x + y * across.y - middle) / halfWidth)) ** 2));
        const glass = new THREE.MeshStandardMaterial({ color: "#f4f7f3", transparent: true, opacity: 0.63, side: THREE.DoubleSide, depthWrite: false, roughness: 0.65 });
        const vertices = [], position = geometry.attributes.position, index = geometry.index;
        const triangles = index ? index.count / 3 : position.count / 3;
        const getVertex = i => { const n = index ? index.getX(i) : i; return { x: position.getX(n), y: position.getY(n) }; };
        function pointOnTriangle(a, b, c, i, j, steps) { return { x: a.x + (b.x - a.x) * i / steps + (c.x - a.x) * j / steps, y: a.y + (b.y - a.y) * i / steps + (c.y - a.y) * j / steps }; }
        function pushVertex(p) { vertices.push(p.x, roofHeight(p.x, p.y), -p.y); }
        const steps = 8;
        for (let t = 0; t < triangles; t++) {
          const a = getVertex(t * 3), b = getVertex(t * 3 + 1), c = getVertex(t * 3 + 2);
          for (let i = 0; i < steps; i++) for (let j = 0; j < steps - i; j++) {
            const p = pointOnTriangle(a,b,c,i,j,steps), q = pointOnTriangle(a,b,c,i+1,j,steps), r = pointOnTriangle(a,b,c,i,j+1,steps);
            pushVertex(p); pushVertex(q); pushVertex(r);
            if (i + j < steps - 1) { const fourth = pointOnTriangle(a,b,c,i+1,j+1,steps); pushVertex(q); pushVertex(fourth); pushVertex(r); }
          }
        }
        const roofGeometry = new THREE.BufferGeometry(); roofGeometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3)); roofGeometry.computeVertexNormals();
        scene.add(new THREE.Mesh(roofGeometry, glass));
        // Crosswise hoops follow the arched cover and are clipped to the
        // recorded footprint rather than assuming a rectangular layout.
        const alongValues = polygon.map(p => p.x * longest.x + p.y * longest.y);
        const alongMin = Math.min(...alongValues), alongMax = Math.max(...alongValues);
        for (let rib = 0; rib <= 8; rib++) {
          const target = alongMin + (alongMax - alongMin) * (rib + 0.01) / 8.02;
          const intersections = [];
          polygon.forEach((a, i) => {
            const b = polygon[(i + 1) % polygon.length];
            const start = a.x * longest.x + a.y * longest.y, end = b.x * longest.x + b.y * longest.y;
            if ((start <= target && target < end) || (end <= target && target < start)) {
              const t = (target - start) / (end - start);
              intersections.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
            }
          });
          intersections.sort((a, b) => (a.x * across.x + a.y * across.y) - (b.x * across.x + b.y * across.y));
          for (let pair = 0; pair + 1 < intersections.length; pair += 2) {
            const a = intersections[pair], b = intersections[pair + 1], points = [];
            for (let step = 0; step <= 20; step++) {
              const t = step / 20, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
              points.push(new THREE.Vector3(x, roofHeight(x, y) + 0.025, -y));
            }
            scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), frame));
            for (const end of [a, b]) scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(end.x, 0.06, -end.y), new THREE.Vector3(end.x, roofHeight(end.x, end.y), -end.y)]), frame));
          }
        }
        polygon.forEach((point, i) => {
          const next = polygon[(i + 1) % polygon.length];
          const wallGeometry = new THREE.BufferGeometry(), wallVertices = [];
          const arc = []; for (let n = 0; n <= 12; n++) { const x = point.x + (next.x - point.x) * n / 12, y = point.y + (next.y - point.y) * n / 12; arc.push(new THREE.Vector3(x, roofHeight(x, y), -y)); }
          for (let n = 0; n < 12; n++) { const a = arc[n], b = arc[n + 1]; const base = i === 0 && (n === 5 || n === 6) ? 2.2 : 0.06; wallVertices.push(a.x,base,a.z, b.x,base,b.z, a.x,a.y,a.z, b.x,base,b.z, b.x,b.y,b.z, a.x,a.y,a.z); }
          wallGeometry.setAttribute("position", new THREE.Float32BufferAttribute(wallVertices, 3));
          wallGeometry.computeVertexNormals(); scene.add(new THREE.Mesh(wallGeometry, glass.clone()));
          scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(arc), frame));
          const edgeLength = Math.hypot(next.x - point.x, next.y - point.y);
          if (i !== 0 && edgeLength > longest.length * 0.55) {
            const netGeometry = new THREE.BufferGeometry();
            netGeometry.setAttribute("position", new THREE.Float32BufferAttribute([
              point.x, 0.45, -point.y, next.x, 0.45, -next.y, point.x, 2.1, -point.y,
              next.x, 0.45, -next.y, next.x, 2.1, -next.y, point.x, 2.1, -point.y,
            ], 3));
            netGeometry.computeVertexNormals();
            scene.add(new THREE.Mesh(netGeometry, new THREE.MeshStandardMaterial({ color: "#39876b", side: THREE.DoubleSide, transparent: true, opacity: 0.57, depthWrite: false, roughness: 1 })));
          }
        });
        // A modeled entrance on the first footprint edge. It is illustrative,
        // not a reading or control of a physical door.
        const first = polygon[0], second = polygon[1];
        const dx = second.x - first.x, dz = -(second.y - first.y);
        const doorWidth = Math.hypot(dx, dz) / 6;
        const doorFrame = new THREE.Group();
        doorFrame.position.set(first.x + dx * 5 / 12, 0.06, -first.y + dz * 5 / 12);
        doorFrame.rotation.y = -Math.atan2(dz, dx);
        const hinge = new THREE.Group(); doorFrame.add(hinge);
        const door = new THREE.Mesh(new THREE.BoxGeometry(doorWidth, 2.14, 0.05), new THREE.MeshStandardMaterial({ color: "#bddbd0", transparent: true, opacity: 0.65, roughness: 0.5 }));
        door.position.set(doorWidth / 2, 1.07, 0); hinge.add(door);
        const outline = new THREE.LineSegments(new THREE.EdgesGeometry(door.geometry), new THREE.LineBasicMaterial({ color: "#426c59" }));
        outline.position.copy(door.position); hinge.add(outline); scene.add(doorFrame);
        const box = { minX: Math.min(...polygon.map(p=>p.x)), maxX: Math.max(...polygon.map(p=>p.x)), minY: Math.min(...polygon.map(p=>p.y)), maxY: Math.max(...polygon.map(p=>p.y)) };
        const slots = []; for (let row=0; row<8; row++) for (let col=0; col<8; col++) { const x=box.minX+(col+0.5)*(box.maxX-box.minX)/8, y=box.minY+(row+0.5)*(box.maxY-box.minY)/8; if (contains(polygon,x,y)) slots.push({x,y}); }
        const visibleBatches = batches.slice(0, Math.min(24, slots.length));
        setModelCount(visibleBatches.length);
        visibleBatches.forEach((batch, index) => {
          const slot = slots[index], color = batch.status === "closed" ? "#94a3b8" : batch.growth_stage === "ready" ? "#d99b32" : "#328751";
          addBox(0.7, 0.25, 0.5, color, slot.x, 0.18, -slot.y);
          const labelCanvas = document.createElement("canvas"); labelCanvas.width = 512; labelCanvas.height = 96;
          const label = labelCanvas.getContext("2d");
          if (label) {
            label.fillStyle = "rgba(255,255,255,0.94)"; label.fillRect(0, 0, 512, 96);
            label.fillStyle = "#14532d"; label.font = "bold 32px sans-serif";
            label.fillText(`${index + 1}. ${batch.batch_name || `${batch.crop} - ${batch.variety}`}`, 12, 40, 488);
            label.fillStyle = "#334155"; label.font = "24px sans-serif";
            label.fillText(`${batch.section} | ${batch.plant_count} plants`, 12, 76, 488);
            const texture = new THREE.CanvasTexture(labelCanvas); texture.colorSpace = THREE.SRGBColorSpace;
            const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
            sprite.position.set(slot.x, 1.1, -slot.y); sprite.scale.set(2.4, 0.45, 1); scene.add(sprite);
          }
        });
        let animation; function render() { hinge.rotation.y += ((modelControls.current.doorOpen ? -Math.PI / 2 : 0) - hinge.rotation.y) * 0.1; glass.opacity += ((modelControls.current.coverOpen ? 0.025 : 0.63) - glass.opacity) * 0.1; controls.update(); renderer.render(scene, camera); animation = requestAnimationFrame(render); } render();
        const resize = new ResizeObserver(() => { if (!host.clientWidth) return; camera.aspect = host.clientWidth / 360; camera.updateProjectionMatrix(); renderer.setSize(host.clientWidth, 360); }); resize.observe(host);
        cleanup = () => { cancelAnimationFrame(animation); resize.disconnect(); controls.dispose(); scene.traverse(object => { object.geometry?.dispose(); if (Array.isArray(object.material)) object.material.forEach(m => { m.map?.dispose(); m.dispose(); }); else { object.material?.map?.dispose(); object.material?.dispose(); } }); frame.dispose(); renderer.dispose(); renderer.domElement.remove(); };
        if (corners && !lowBandwidth) {
          const result = await satelliteTexture(THREE, corners);
          if (cancelled) { result?.texture.dispose(); return; }
          if (result) { const uv = geometry.attributes.uv; for (let i=0; i<uv.count; i++) { const world = { lng: center.lng + uv.getX(i) * extent / 12 / Math.cos(center.lat * Math.PI / 180), lat: center.lat + uv.getY(i) * extent / 12 }; const pixel = mercator(world, result.zoom); uv.setXY(i, (pixel.x-result.bounds.minX)/result.bounds.width, 1-(pixel.y-result.bounds.minY)/result.bounds.height); } uv.needsUpdate = true; material.map = result.texture; material.color.set("#ffffff"); material.needsUpdate = true; setImagery("available"); } else setImagery("unavailable");
        } else setImagery(lowBandwidth ? "unavailable" : "unmarked");
      } catch { if (!cancelled) setError("The 3D view could not start on this device. The batch list remains available below."); }
    }
    setError(""); setImagery("loading"); void start(); return () => { cancelled = true; cleanup(); };
  }, [space.id, batches, structure, lowBandwidth]);
  return <div><div ref={mount} className="overflow-hidden rounded-lg bg-[#edf6ee]" aria-label={`3D model of ${space.name}`} role="img"/>{error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}<div className="mt-3 flex flex-wrap gap-2"><button type="button" aria-pressed={doorOpen} onClick={() => setDoorOpen(value => !value)} className="rounded-lg border border-[#b9dcc2] bg-white px-3 py-2 text-sm font-semibold text-[#145c36]">{doorOpen ? "Close model door" : "Open model door"}</button><button type="button" aria-pressed={coverOpen} onClick={() => setCoverOpen(value => !value)} className="rounded-lg border border-[#b9dcc2] bg-white px-3 py-2 text-sm font-semibold text-[#145c36]">{coverOpen ? "Show model cover" : "See inside model"}</button></div><p className="mt-2 text-xs text-slate-500">{imagery === "available" ? "Satellite imagery is mapped to your marked footprint." : imagery === "unmarked" ? "Mark this growing space's corners on the map to match the footprint." : imagery === "unavailable" ? "Satellite imagery could not be loaded in the 3D view; showing a plain footprint." : "Loading satellite imagery..."} Drag to rotate and scroll to zoom. The door and cover controls change only this illustration; they are not connected to physical equipment. Batch records refresh separately. Showing {modelCount} of {batches.length} batches in the model.</p></div>;
}
