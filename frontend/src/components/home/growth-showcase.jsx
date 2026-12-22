"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Sprout } from "lucide-react";

const stages = [
  { label: "Seed", title: "It starts with a seed.", description: "Seeds are placed in a soil-filled nursery tray, ready to germinate.", image: "https://images.pexels.com/photos/7728402/pexels-photo-7728402.jpeg?auto=compress&cs=tinysrgb&w=1200", alt: "Hands sowing seeds in a tray of soil" },
  { label: "5 days", title: "A sprout emerges.", description: "Small sprouts begin to appear in the tray.", image: "https://images.pexels.com/photos/7728407/pexels-photo-7728407.jpeg?auto=compress&cs=tinysrgb&w=1200", alt: "New sprouts growing in a seedling tray" },
  { label: "10 days", title: "A young seedling takes shape.", description: "Young seedlings develop stems and leaves in their tray cells.", image: "https://images.pexels.com/photos/7728883/pexels-photo-7728883.jpeg?auto=compress&cs=tinysrgb&w=1200", alt: "Young seedlings growing in nursery trays" },
  { label: "20 days", title: "Preparing for the field.", description: "The seedlings grow stronger in the tray as they approach transplanting.", image: "https://images.pexels.com/photos/7728052/pexels-photo-7728052.jpeg?auto=compress&cs=tinysrgb&w=1200", alt: "Seedlings growing in a nursery tray" },
];

export function GrowthShowcase() {
  const [stage, setStage] = useState(0);
  return <section className="growth-showcase"><div className="wrap growth-grid"><div className="growth-copy"><p className="eyebrow">From nursery fields</p><h2>Watch a seedling grow.</h2><p>Explore the journey from seed to young plant, inspired by the nurseries and farms of South India.</p><div className="growth-timeline" role="group" aria-label="Choose a growth stage">{stages.map((item, index) => <button type="button" key={item.label} onClick={() => setStage(index)} aria-pressed={stage === index} className={index < stage ? "completed" : ""}><span className="growth-timeline-dot" aria-hidden="true"/><span>{item.label}</span></button>)}</div><div className="growth-details" aria-live="polite"><span><Sprout size={19} aria-hidden="true"/></span><div><h3>{stages[stage].title}</h3><p>{stages[stage].description}</p></div></div><p className="growth-note"></p><Link className="text-link" href="/seedling">Explore seedlings <ArrowRight size={17}/></Link></div><div className="growth-scene"><div className="growth-photo" role="img" aria-label={stages[stage].alt} style={{ backgroundImage: `url("${stages[stage].image}")` }}/><span className="growth-scene-label">{stages[stage].label}</span></div></div></section>;
}
