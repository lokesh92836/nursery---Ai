"use client";
import { useEffect, useRef, useState } from "react";

export function Irrigation3D({ outline, lines }) {
  const mount = useRef(null); const [error, setError] = useState("");
  useEffect(() => { let cancelled = false, cleanup = () => {};
    async function start() {
      try {
        const THREE = await import("three"); const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
        if (cancelled || !mount.current) return;
        const host = mount.current, scene = new THREE.Scene(); scene.background = new THREE.Color("#e7f1e8");
        const camera = new THREE.PerspectiveCamera(42, host.clientWidth / 288, 0.1, 100); camera.position.set(10, 11, 15);
        const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); renderer.setSize(host.clientWidth, 288); host.appendChild(renderer.domElement);
        const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.maxPolarAngle = Math.PI / 2.05; controls.minDistance = 5; controls.maxDistance = 40;
        scene.add(new THREE.HemisphereLight(0xffffff, 0x708b70, 2)); const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(4,10,5); scene.add(sun);
        const shape = new THREE.Shape(); outline.forEach((p,i) => { const x = (p.x - .5) * 12, y = (p.y - .5) * 7.2; if (i) shape.lineTo(x,y); else shape.moveTo(x,y); }); shape.closePath();
        const ground = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshStandardMaterial({ color: "#d8ead7", side: THREE.DoubleSide })); ground.rotation.x = -Math.PI / 2; scene.add(ground);
        const frameMaterial = new THREE.LineBasicMaterial({ color: "#4d8060" }); const frame = outline.map(p => new THREE.Vector3((p.x-.5)*12, .04, (p.y-.5)*7.2)); frame.push(frame[0].clone()); scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(frame), frameMaterial));
        for (const line of lines) {
          const a = new THREE.Vector3((line.start.x-.5)*12, .13, (line.start.y-.5)*7.2), b = new THREE.Vector3((line.end.x-.5)*12, .13, (line.end.y-.5)*7.2); const direction = new THREE.Vector3().subVectors(b,a), length = direction.length();
          if (!length) continue;
          const pipe = new THREE.Mesh(new THREE.CylinderGeometry(.07,.07,length,8), new THREE.MeshStandardMaterial({ color: "#1175a3" })); pipe.position.copy(a).add(b).multiplyScalar(.5); pipe.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0), direction.normalize()); scene.add(pipe);
          const shown = Math.min(line.emitter_count, 30); for (let i=0;i<shown;i++) { const pos = a.clone().lerp(b, (i+.5)/shown); const emitter = new THREE.Mesh(new THREE.SphereGeometry(.1,8,6), new THREE.MeshStandardMaterial({ color:"#075985" })); emitter.position.copy(pos); emitter.position.y = .23; scene.add(emitter); }
        }
        let animation; function render() { controls.update(); renderer.render(scene,camera); animation=requestAnimationFrame(render); } render();
        const resize = new ResizeObserver(() => { if (!host.clientWidth) return; camera.aspect=host.clientWidth/288; camera.updateProjectionMatrix(); renderer.setSize(host.clientWidth,288); }); resize.observe(host);
        cleanup = () => { cancelAnimationFrame(animation); resize.disconnect(); controls.dispose(); scene.traverse(object => { object.geometry?.dispose(); if (Array.isArray(object.material)) object.material.forEach(m => m.dispose()); else object.material?.dispose(); }); frameMaterial.dispose(); renderer.dispose(); renderer.domElement.remove(); };
      } catch { if (!cancelled) setError("The 3D view could not start. Use the 2D plan instead."); }
    }
    setError(""); void start(); return () => { cancelled = true; cleanup(); };
  }, [outline, lines]);
  return <div><div ref={mount} className="h-72 overflow-hidden rounded-xl" role="img" aria-label="3D irrigation plan"/>{error && <p role="alert" className="text-sm text-red-700">{error}</p>}</div>;
}
