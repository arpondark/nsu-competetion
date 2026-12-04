"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Search } from "lucide-react";
import { DmaMap, MapLegend, useReducedMotion } from "@/components/map/DmaMap";
import { useOperations } from "@/lib/useOperations";
import { assessmentDataLabel, number } from "@/lib/operations";
import { formatRiskType } from "@/lib/wording";

export default function DmaDirectory() {
  const { areas, items, directory } = useOperations();
  const [focus, setFocus] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const reducedMotion = useReducedMotion();
  const picked = focus ?? items[0]?.dma_id ?? areas[0]?.dma_id ?? null;
  const selected = areas.find(area => area.dma_id === picked);
  const visible = [...areas].filter(area => `${area.name} ${area.dma_id}`.toLowerCase().includes(search.toLowerCase())).sort((a,b) => (a.assessment?.rank ?? Infinity) - (b.assessment?.rank ?? Infinity));
  return <div className="ops-stack">
    <div className="ops-heading"><div><h1>DMA intelligence</h1><p>Explore district geometry, data quality and ranked evidence.</p></div><Link className="ops-outline" href="/queue">Overview <ArrowRight size={14} /></Link></div>
    <div className="ops-workspace directory-workspace">
      <section className="ops-panel network-panel"><div className="ops-section-head"><h2>District network</h2><span>{areas.length ? `${areas.length} districts` : "District directory"}</span></div>
        <div className="ops-map directory-map">{areas.length ? <DmaMap areas={areas} selectedId={picked} onSelect={setFocus} reduceMotion={reducedMotion} /> : <p className="ops-empty">{directory.isError ? "District coordinates unavailable." : "Loading districts…"}</p>}</div>
        <MapLegend />
        {selected && <div className="network-selection"><span><strong>{selected.name}</strong><small>{selected.dma_id}{selected.criticalSites.length > 0 && ` · ${selected.criticalSites.map(site => site.name).join(", ")}`}</small></span><Link href={`/dma/${selected.dma_id}`} className="ops-primary">View intelligence <ArrowRight size={15} /></Link></div>}
      </section>
      <section className="ops-panel"><div className="ops-section-head"><h2>Districts</h2></div>
        <div className="filter-row"><label><Search size={15} aria-hidden="true" /><input className="field-control" aria-label="Search districts" placeholder="Search districts" value={search} onChange={(event) => setSearch(event.target.value)} /></label></div>
        <ul className="directory-list">{visible.map(area => <li key={area.dma_id} data-selected={area.dma_id === picked}><button className="dma-picker" type="button" aria-pressed={area.dma_id === picked} onClick={() => setFocus(area.dma_id)}>{area.name} <small>{area.dma_id}</small></button><p>{area.assessment ? `${formatRiskType(area.assessment.risk_type)} · Priority ${number(area.assessment.priority_score)} · ${assessmentDataLabel(area.assessment)}` : "No assessment"}</p><Link href={`/dma/${area.dma_id}`} className="ops-text-link">Details <ArrowRight size={13} /></Link></li>)}</ul>
        {!visible.length && <p className="ops-empty">{search ? "No districts match the search." : "District directory unavailable."}</p>}
      </section>
    </div>
  </div>;
}
