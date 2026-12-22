"use client";

import { useEffect, useRef, useState } from "react";
import { Sprout, Award, QrCode, Store, Trees, ShieldCheck, CircleDot } from "lucide-react";
import { useLanguage } from "@/features/i18n/language-context";

const stages = [["Seed", "Every journey starts with a carefully chosen seed.", CircleDot], ["Germination", "The first signs of life emerge in the nursery.", Sprout], ["Growth", "Follow progress as young seedlings grow stronger.", Sprout], ["Quality grade", "Record the checks that help identify healthy plants.", Award], ["QR passport", "Connect a plant to the story behind it.", QrCode], ["Marketplace", "Help growers find seedlings for their fields.", Store], ["Farm", "Continue the journey after transplanting.", Trees], ["Protection", "Explore alerts that help protect growing crops.", ShieldCheck]];

export function Journey() {
  const [active, setActive] = useState(0);
  const [speed, setSpeed] = useState("normal");
  const [visible, setVisible] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(true);
  const sectionRef = useRef(null);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update(); query.addEventListener("change", update);
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.15 });
    if (sectionRef.current) observer.observe(sectionRef.current);
    return () => { query.removeEventListener("change", update); observer.disconnect(); };
  }, []);
  useEffect(() => {
    if (!visible || interacting || reducedMotion || speed === "paused") return;
    const delay = { slow: 6000, normal: 3500, fast: 1800 }[speed];
    const timer = window.setInterval(() => setActive(value => (value + 1) % stages.length), delay);
    return () => window.clearInterval(timer);
  }, [visible, interacting, reducedMotion, speed]);
  const ActiveIcon = stages[active][2];
  return <section className="journey" ref={sectionRef}><div className="wrap"><div className="journey-heading"><p className="eyebrow">The seed-to-field journey</p><h2>One plant, followed from seed to field.</h2><p>A little more visibility at every stage of the journey.</p></div><div className="journey-marquee" aria-label="Journey stages"><div className="journey-marquee-track">{[0, 1].map(copy => <div className="journey-marquee-group" key={copy} aria-hidden={copy === 1}>{stages.map(([title, , Icon], index) => <div className="journey-marquee-item" key={title}><span className="journey-marquee-icon"><Icon size={23} strokeWidth={1.5} aria-hidden="true"/></span><span><small>0{index + 1}</small><strong>{title}</strong></span><span className="journey-marquee-divider" aria-hidden="true"/></div>)}</div>)}</div></div><div className="journey-layout"><div className="journey-visual"><div className="journey-circle"><ActiveIcon size={110} strokeWidth={1} aria-hidden="true"/></div><div className="journey-visual-label"><strong>{stages[active][0]}</strong><span>0{active + 1} / 08</span></div></div><div><fieldset className="journey-speed" disabled={reducedMotion}><legend>Journey speed</legend>{[["paused", "Paused"], ["slow", "Slow"], ["normal", "Normal"], ["fast", "Fast"]].map(([value, label]) => <label key={value}><input type="radio" name="journey-speed" value={value} checked={speed === value} onChange={() => setSpeed(value)}/><span>{label}</span></label>)}</fieldset>{reducedMotion && <p className="journey-motion-note">Automatic playback is off because reduced motion is enabled.</p>}<div className="journey-list" onMouseEnter={() => setInteracting(true)} onMouseLeave={() => setInteracting(false)} onFocus={() => setInteracting(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(false); }}>{stages.map(([title, description, Icon], i) => <button type="button" key={title} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onClick={() => setActive(i)} className={active === i ? "journey-stage active" : "journey-stage"} aria-pressed={active === i}><span className="stage-icon"><Icon size={20} aria-hidden="true"/></span><span className="stage-content"><span className="stage-number">0{i + 1}</span><strong>{title}</strong><small>{description}</small></span></button>)}</div></div></div></div></section>;
}

export function LanguagePrompt() {
  const { setLanguage } = useLanguage();
  const [open, setOpen] = useState(false);
  useEffect(() => { try { setOpen(!localStorage.getItem("krishinest_ai_lang")); } catch {} }, []);
  useEffect(() => { if (!open) return; const close = (e) => { if (e.key === "Escape") setOpen(false); }; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close); }, [open]);
  if (!open) return null;
  return <div className="language-overlay"><div role="dialog" aria-modal="true" aria-labelledby="language-title" className="language-modal"><Sprout size={28}/><h2 id="language-title">Choose your language</h2><p>You can change this any time from the navigation.</p>{[["en", "English"], ["te", "తెలుగు"], ["hi", "हिन्दी"]].map(([code,label]) => <button key={code} onClick={() => { setLanguage(code); setOpen(false); }}>{label}<span>→</span></button>)}</div></div>;
}
