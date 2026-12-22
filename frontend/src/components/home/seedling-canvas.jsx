"use client";

import { useEffect, useRef, useState } from "react";

export function SeedlingCanvas({ stage = 3 }) {
  const container = useRef(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false, cleanup = () => {};
    async function start() {
      const THREE = await import("three");
      if (cancelled || !container.current) return;
      const host = container.current;
      let renderer;
      try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true }); } catch { return; }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setClearColor(0x000000, 0);
      host.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100); camera.position.set(3.8, 3.1, 6.4); camera.lookAt(0, 1.1, 0);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x709075, 2.1));
      const light = new THREE.DirectionalLight(0xffffff, 2.1); light.position.set(3, 7, 4); scene.add(light);
      const plant = new THREE.Group(); scene.add(plant);
      const material = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra });
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(1, .7, 1.1, 48), material(0xb97c54)); pot.position.y = .55; plant.add(pot);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.03, .16, 48), material(0xc78d65)); rim.position.y = 1.05; plant.add(rim);
      const soil = new THREE.Mesh(new THREE.CylinderGeometry(.94, .94, .08, 48), material(0x60472f)); soil.position.y = 1.15; plant.add(soil);
      const seed = new THREE.Mesh(new THREE.SphereGeometry(.15, 20, 16), material(0xb99a5a)); seed.scale.set(1, .65, .7); seed.position.y = 1.24; seed.visible = stage === 0; plant.add(seed);
      const growth = new THREE.Group(); growth.position.y = 1.15; growth.scale.setScalar([0.01, 0.32, 0.62, 1][stage]); growth.visible = stage > 0; plant.add(growth);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(.045, .075, 1.45, 12), material(0x3f8550)); stem.position.y = .7; growth.add(stem);
      const leaves = [];
      for (let i = 0; i < 6; i++) {
        const pivot = new THREE.Group(); pivot.position.y = .3 + i * .2; pivot.rotation.y = i * 2.4; pivot.visible = i < [0, 2, 4, 6][stage];
        const leaf = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), material(i % 2 ? 0x4d9f60 : 0x77b978, { side: THREE.DoubleSide }));
        leaf.scale.set(.65 - i * .035, .075, .25 - i * .01); leaf.position.set(.51 - i * .025, .14, 0); leaf.rotation.z = .35; pivot.add(leaf); growth.add(pivot); leaves.push(pivot);
      }
      const ground = new THREE.Mesh(new THREE.CircleGeometry(2.2, 64), new THREE.MeshBasicMaterial({ color: 0x9ac7a5, transparent: true, opacity: .22 })); ground.rotation.x = -Math.PI / 2; ground.position.y = -.02; scene.add(ground);
      const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
      let visible = true, frame = 0, pointerX = 0, pointerY = 0;
      const resize = () => { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.render(scene, camera); };
      const pointer = e => { const rect = host.getBoundingClientRect(); pointerX = (e.clientX - rect.left) / rect.width - .5; pointerY = (e.clientY - rect.top) / rect.height - .5; };
      const draw = time => { if (!visible || cancelled) return; if (!motion.matches) { plant.rotation.y = time * .00022 + pointerX * .25; plant.rotation.x += (-pointerY * .08 - plant.rotation.x) * .03; leaves.forEach((leaf, i) => { leaf.rotation.z = Math.sin(time * .001 + i) * .035; }); } renderer.render(scene, camera); if (!motion.matches) frame = requestAnimationFrame(draw); };
      const observer = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; cancelAnimationFrame(frame); if (visible) draw(performance.now()); }); observer.observe(host);
      const reduced = () => { cancelAnimationFrame(frame); if (visible) draw(performance.now()); }; motion.addEventListener("change", reduced);
      window.addEventListener("resize", resize); host.addEventListener("pointermove", pointer); resize(); setReady(true);
      cleanup = () => { observer.disconnect(); motion.removeEventListener("change", reduced); window.removeEventListener("resize", resize); host.removeEventListener("pointermove", pointer); cancelAnimationFrame(frame); scene.traverse(object => { if (object.geometry) object.geometry.dispose(); if (object.material) object.material.dispose(); }); renderer.dispose(); renderer.domElement.remove(); };
    }
    start().catch(() => {});
    return () => { cancelled = true; cleanup(); };
  }, [stage]);
  return <div className="seedling-canvas" ref={container} role="img" aria-label={`Illustrative 3D plant at ${["the seed stage", "5 days", "10 days", "20 days"][stage]}`}>{!ready && <span className="growth-fallback">{["Seed", "5 days", "10 days", "20 days"][stage]}</span>}</div>;
}
