"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { project, unproject, zoomAround } from "@/features/nursery/map-zoom";

const SIZE = 256;
export function boundaryArea(points) { if (points.length < 3) return 0; let sum = 0; for (let i = 0; i < points.length; i++) { const a = points[i], b = points[(i + 1) % points.length]; sum += (b.lng - a.lng) * Math.PI / 180 * (2 + Math.sin(a.lat * Math.PI / 180) + Math.sin(b.lat * Math.PI / 180)); } return Math.abs(sum * 6371008.8 ** 2 / 2); }
export function NurseryMap({ layout, mode, onMapClick, onOpen, selectedStructure, onViewChange, draftCorners = [] }) {
  const ref = useRef(null); const drag = useRef(null); const touches = useRef(new Map()); const pinch = useRef(null); const suppressClick = useRef(false); const lastWheel = useRef(0); const [mapStyle, setMapStyle] = useState("satellite"); const [search, setSearch] = useState(""); const [focusedStructureId, setFocusedStructureId] = useState("");
  useEffect(() => { setFocusedStructureId(""); }, [layout.center.lat, layout.center.lng]);
  const query = search.trim().toLocaleLowerCase();
  const searchResults = query ? layout.structures.filter(item => String(item.name ?? "").toLocaleLowerCase().includes(query)) : [];
  const focusedStructure = layout.structures.find(item => item.id === focusedStructureId);
  const center = project(focusedStructure || layout.center, layout.zoom);
  const viewRef = useRef({ center, zoom: layout.zoom, onViewChange });
  viewRef.current = { center, zoom: layout.zoom, onViewChange };
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    function wheel(event) {
      if (event.target.closest("[data-map-control]")) return;
      event.preventDefault();
      if (Date.now() - lastWheel.current < 180) return;
      lastWheel.current = Date.now();
      const { center: current, zoom, onViewChange: update } = viewRef.current;
      const nextZoom = Math.max(2, Math.min(20, zoom + (event.deltaY < 0 ? 1 : -1)));
      if (nextZoom === zoom) return;
      const box = node.getBoundingClientRect(), dx = event.clientX - box.left - box.width / 2, dy = event.clientY - box.top - box.height / 2;
      const next = zoomAround(current, zoom, nextZoom, dx, dy);
      setFocusedStructureId(""); update(next, nextZoom);
    }
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, []);
  function pointerDown(event) {
    if ((event.pointerType === "mouse" && event.button !== 0) || event.target.closest("button, input, a, [data-map-control]")) return;
    suppressClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.pointerType === "touch") {
      touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.current.size === 2) {
        const [a, b] = [...touches.current.values()];
        pinch.current = { distance: Math.hypot(a.x - b.x, a.y - b.y) };
        drag.current = null; suppressClick.current = true;
        return;
      }
    }
    drag.current = { x: event.clientX, y: event.clientY, center, moved: false, pointerId: event.pointerId };
  }
  function pointerMove(event) {
    if (touches.current.has(event.pointerId)) {
      touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch.current && touches.current.size >= 2) {
        const [a, b] = [...touches.current.values()], distance = Math.hypot(a.x - b.x, a.y - b.y);
        const ratio = distance / Math.max(pinch.current.distance, 1);
        if (ratio >= 1.3 || ratio <= 1 / 1.3) {
          const { center: current, zoom, onViewChange: update } = viewRef.current;
          const nextZoom = Math.max(2, Math.min(20, zoom + (ratio > 1 ? 1 : -1)));
          if (nextZoom !== zoom) {
            const box = ref.current.getBoundingClientRect(), dx = (a.x + b.x) / 2 - box.left - box.width / 2, dy = (a.y + b.y) / 2 - box.top - box.height / 2;
            setFocusedStructureId(""); update(zoomAround(current, zoom, nextZoom, dx, dy), nextZoom);
          }
          pinch.current.distance = distance;
        }
        return;
      }
    }
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const dx = event.clientX - state.x, dy = event.clientY - state.y;
    if (!state.moved && Math.hypot(dx, dy) < 5) return;
    state.moved = true; setFocusedStructureId("");
    const point = unproject(state.center.x - dx, state.center.y - dy, layout.zoom);
    onViewChange(point, layout.zoom);
  }
  function pointerUp(event) {
    if (touches.current.has(event.pointerId)) {
      touches.current.delete(event.pointerId);
      if (pinch.current) { suppressClick.current = true; drag.current = null; pinch.current = null; return; }
    }
    if (drag.current?.pointerId !== event.pointerId) return;
    suppressClick.current = drag.current.moved;
    drag.current = null;
  }
  function zoomBy(amount) {
    const zoom = Math.max(2, Math.min(20, layout.zoom + amount));
    if (zoom !== layout.zoom) { setFocusedStructureId(""); onViewChange(unproject(center.x, center.y, layout.zoom), zoom); }
  }
  const tiles = useMemo(() => { const cx = Math.floor(center.x / SIZE), cy = Math.floor(center.y / SIZE), limit = 2 ** layout.zoom, result = []; for (let y = cy - 3; y <= cy + 3; y++) for (let x = cx - 4; x <= cx + 4; x++) if (y >= 0 && y < limit) result.push({ x, y, tx: (x + limit) % limit }); return result; }, [center.x, center.y, layout.zoom]);
  // Reference tiles stop at level 19; enlarge their parent tiles at level 20.
  const labelZoom = Math.min(layout.zoom, 19);
  const labelScale = 2 ** (layout.zoom - labelZoom);
  const labelTiles = useMemo(() => {
    const unique = new Map();
    for (const tile of tiles) {
      const x = Math.floor(tile.x / labelScale), y = Math.floor(tile.y / labelScale);
      const limit = 2 ** labelZoom;
      unique.set(`${x}-${y}`, { x, y, tx: ((x % limit) + limit) % limit });
    }
    return [...unique.values()];
  }, [tiles, labelScale, labelZoom]);
  const rel = point => { const pos = project(point, layout.zoom); return { x: pos.x - center.x, y: pos.y - center.y }; };
  function click(e) { if (suppressClick.current) { suppressClick.current = false; return; } if (!onMapClick) return; const box = ref.current.getBoundingClientRect(); onMapClick(unproject(center.x + e.clientX - box.left - box.width / 2, center.y + e.clientY - box.top - box.height / 2, layout.zoom)); }
  const pixelsPerMetre = (SIZE * 2 ** layout.zoom) / (40075016.686 * Math.cos((focusedStructure || layout.center).lat * Math.PI / 180));
  return <div ref={ref} onClick={click} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} style={{ touchAction: "none" }} className={`relative h-[440px] overflow-hidden rounded-xl bg-[#dce8db] sm:h-[520px] ${onMapClick ? "cursor-crosshair" : ""}`}>
    <div data-map-control className="absolute right-2 top-2 z-10 w-64 max-w-[90%] rounded-lg bg-white p-2 shadow" onClick={e => e.stopPropagation()}>
      <label className="flex items-center gap-2 text-xs font-medium text-slate-600"><Search size={14} aria-hidden="true"/><span className="sr-only">Search map by name</span><input className="min-w-0 flex-1 rounded border border-slate-200 px-2 py-1.5 text-sm font-normal text-slate-900 outline-none focus:border-green-700" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name" /></label>
      {query && <div className="mt-1 max-h-40 overflow-y-auto" role="group" aria-label="Map search results">{searchResults.length ? searchResults.map(item => <button key={item.id} type="button" aria-pressed={focusedStructureId === item.id} className="block w-full truncate rounded px-2 py-1.5 text-left text-sm hover:bg-green-50" onClick={() => setFocusedStructureId(item.id)}>{item.name}</button>) : <p className="px-2 py-1.5 text-xs text-slate-500">No matching structures</p>}</div>}
    </div>
    <div data-map-control className="absolute left-2 top-10 z-10 flex gap-1 rounded-lg bg-white p-1 shadow"><button type="button" aria-pressed={mapStyle === "satellite"} onClick={() => setMapStyle("satellite")} className={`rounded px-2 py-1 text-xs ${mapStyle === "satellite" ? "bg-green-800 text-white" : "text-slate-700"}`}>Satellite</button><button type="button" aria-pressed={mapStyle === "street"} onClick={() => setMapStyle("street")} className={`rounded px-2 py-1 text-xs ${mapStyle === "street" ? "bg-green-800 text-white" : "text-slate-700"}`}>Street map</button></div>
    <div className="absolute left-1/2 top-1/2">{labelTiles.map(tile => <img key={`${tile.x}-${tile.y}`} alt="" draggable="false" className="pointer-events-none absolute max-w-none" width={SIZE * labelScale} height={SIZE * labelScale} style={{ left: tile.x * SIZE * labelScale - center.x, top: tile.y * SIZE * labelScale - center.y }} src={mapStyle === "street" ? `https://tile.openstreetmap.org/${labelZoom}/${tile.tx}/${tile.y}.png` : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${labelZoom}/${tile.y}/${tile.tx}`}/>)}</div>
    {mapStyle === "satellite" && <div className="pointer-events-none absolute left-1/2 top-1/2" aria-hidden="true">{["World_Transportation", "World_Boundaries_and_Places"].map(layer => labelTiles.map(tile => <img key={`${layer}-${tile.x}-${tile.y}`} alt="" draggable="false" className="absolute max-w-none" width={SIZE * labelScale} height={SIZE * labelScale} style={{ left: tile.x * SIZE * labelScale - center.x, top: tile.y * SIZE * labelScale - center.y }} src={`https://server.arcgisonline.com/ArcGIS/rest/services/Reference/${layer}/MapServer/tile/${labelZoom}/${tile.y}/${tile.tx}`}/>))}</div>}
    <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"><g style={{ transform: "translate(50%, 50%)" }}>{layout.boundary.length > 1 && <polygon points={layout.boundary.map(p => { const q = rel(p); return `${q.x},${q.y}`; }).join(" ")} fill="#4ade8033" stroke="#a3ff9d" strokeWidth="2" strokeDasharray="6 3"/>}{layout.structures.filter(item => item.corners?.length >= 3).map(item => <polygon key={item.id} points={item.corners.map(p => { const q = rel(p); return `${q.x},${q.y}`; }).join(" ")} fill={selectedStructure === item.id ? "#facc1566" : "#16a34a66"} stroke={selectedStructure === item.id ? "#fde047" : "#ffffff"} strokeWidth="3"/>)}{draftCorners.length > 1 && <polyline points={draftCorners.map(p => { const q = rel(p); return `${q.x},${q.y}`; }).join(" ")} fill="none" stroke="#facc15" strokeWidth="3"/>}{draftCorners.map((p,i) => { const q = rel(p); return <g key={i}><circle cx={q.x} cy={q.y} r="7" fill="#facc15" stroke="#365314" strokeWidth="2"/><text x={q.x + 8} y={q.y - 8} fill="white" stroke="#14532d" strokeWidth="3" paintOrder="stroke" fontSize="12">{i+1}</text></g>; })}{layout.boundary.map((p,i) => { const q=rel(p); return <circle key={i} cx={q.x} cy={q.y} r="5" fill="white" stroke="#167b40" strokeWidth="2"/>; })}</g></svg>
    {layout.structures.map(item => { const q=rel(item); const selected = selectedStructure === item.id || focusedStructureId === item.id; return <button key={item.id} type="button" onClick={e => { e.stopPropagation(); onOpen(item); }} style={{ left: `calc(50% + ${q.x}px)`, top: `calc(50% + ${q.y}px)`, width: item.corners?.length ? "auto" : Math.max(28, item.width * pixelsPerMetre), height: item.corners?.length ? "auto" : Math.max(24, item.height * pixelsPerMetre), transform: `translate(-50%, -50%) rotate(${item.corners?.length ? 0 : item.rotation}deg)` }} className={`absolute flex items-center justify-center rounded border-2 px-1 text-center text-[10px] font-bold shadow ${selected ? "border-yellow-300 bg-emerald-200/90 text-emerald-950" : "border-white bg-emerald-800/80 text-white"}`}><span className="line-clamp-2">{item.name}</span></button>; })}
    <a data-map-control href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${encodeURIComponent(`${(focusedStructure || layout.center).lat},${(focusedStructure || layout.center).lng}`)}`} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="absolute bottom-8 left-2 z-10 rounded-lg bg-white px-3 py-2 text-xs font-medium text-green-900 shadow">Open Google Street View</a>
    <div data-map-control className="absolute bottom-8 right-2 z-10 flex flex-col overflow-hidden rounded-lg bg-white shadow"><button type="button" aria-label="Zoom in" onClick={() => zoomBy(1)} disabled={layout.zoom >= 20} className="px-3 py-2 text-lg font-semibold disabled:opacity-40">+</button><button type="button" aria-label="Zoom out" onClick={() => zoomBy(-1)} disabled={layout.zoom <= 2} className="border-t px-3 py-2 text-lg font-semibold disabled:opacity-40">-</button></div>
    <div className="absolute bottom-1 right-1 rounded bg-black/70 px-2 py-1 text-[10px] text-white">{mapStyle === "street" ? <>Map data: <a data-map-control onClick={e => e.stopPropagation()} className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a></> : "Imagery: Esri, Maxar, Earthstar Geographics; labels: Esri, HERE, Garmin, OpenStreetMap contributors and GIS User Community"}</div>
    <div className="absolute left-2 top-2 rounded bg-white/90 px-2 py-1 text-xs font-medium">{mode === "draw" ? "Click each corner, then finish the polyhouse" : mode === "boundary" ? "Click map to add corners" : mode === "place" ? "Click map to place a structure" : mode === "move" ? "Click map to move the selected structure" : mode === "edit" ? "Click a structure to edit" : "Satellite view"}</div>
  </div>;
}
