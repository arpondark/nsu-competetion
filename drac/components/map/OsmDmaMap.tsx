"use client";

import "leaflet/dist/leaflet.css";
import React, { useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import { CircleMarker, GeoJSON, MapContainer, Marker, TileLayer, Tooltip, useMap } from "react-leaflet";
import {
  DHAKA_CENTER,
  PIN_ANCHOR,
  PIN_SIZE,
  areaBounds,
  pinHtml,
  toneFor,
  type MapArea,
  type MapViewProps,
} from "./mapModel";

function FitAndFollow({ areas, selectedId, reduceMotion }: Omit<MapViewProps, "onSelect">) {
  const map = useMap();
  const fitted = useRef(false);

  // Fit once to every area as soon as they are known.
  useEffect(() => {
    if (fitted.current) return;
    const b = areaBounds(areas);
    if (!b) return;
    map.fitBounds(
      [
        [b.south, b.west],
        [b.north, b.east],
      ],
      { padding: [48, 48], maxZoom: 14 }
    );
    fitted.current = true;
  }, [areas, map]);

  // Follow the selection (keyboard and list selection included).
  useEffect(() => {
    const a = areas.find((x) => x.dma_id === selectedId);
    if (!a || !fitted.current) return;
    const target = L.latLng(a.lat, a.lng);
    if (map.getBounds().pad(-0.2).contains(target)) return;
    if (reduceMotion) map.setView(target, map.getZoom());
    else map.flyTo(target, Math.max(map.getZoom(), 13), { duration: 0.6 });
  }, [areas, map, reduceMotion, selectedId]);

  return null;
}

function AreaLayer({ area, selected, onSelect }: { area: MapArea; selected: boolean; onSelect: () => void }) {
  const tone = toneFor(area.assessment);
  const icon = useMemo(
    () =>
      L.divIcon({
        html: pinHtml(area, selected),
        className: "", // drop Leaflet's default white square
        iconSize: [PIN_SIZE.width, PIN_SIZE.height],
        iconAnchor: [PIN_ANCHOR.x, PIN_ANCHOR.y],
      }),
    [area, selected]
  );
  const label = `${area.dma_id} ${area.name}: ${tone.label}${area.assessment ? `, pressure feed ${area.assessment.data_freshness.pressure_feed === "none" ? "unknown" : area.assessment.data_freshness.pressure_feed}` : ""}`;

  return (
    <>
      {area.boundary && (
        <GeoJSON
          data={area.boundary}
          style={{
            color: tone.color,
            weight: selected ? 3 : 1.5,
            fillColor: tone.fill,
            fillOpacity: selected ? 0.28 : 0.16,
          }}
          eventHandlers={{ click: onSelect }}
        />
      )}
      {selected && area.criticalSites?.map((site) => (
        <CircleMarker key={site.site_id} center={[site.lat, site.lon]} radius={5} pathOptions={{ color: "#2563eb", fillColor: "white", fillOpacity: 1, weight: 2 }}>
          <Tooltip>{site.name} · {site.site_type.replaceAll("_", " ")}</Tooltip>
        </CircleMarker>
      ))}
      <Marker
        position={[area.lat, area.lng]}
        icon={icon}
        title={label}
        alt={label}
        keyboard
        zIndexOffset={selected ? 1000 : 0}
        eventHandlers={{ click: onSelect, keypress: onSelect }}
      >
        <Tooltip direction="top" offset={[0, -18]}>
          {label}
        </Tooltip>
      </Marker>
    </>
  );
}

export default function OsmDmaMap({ areas, selectedId, onSelect, reduceMotion }: MapViewProps) {
  return (
    <MapContainer
      center={[DHAKA_CENTER.lat, DHAKA_CENTER.lng]}
      zoom={12}
      scrollWheelZoom={false}
      zoomAnimation={!reduceMotion}
      className="h-full w-full"
      attributionControl
    >
      {/* Standard OpenStreetMap tiles: no API key. Fine for a demo; see the OSM tile usage policy before real use. */}
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
      />
      {areas.map((a) => (
        <AreaLayer
          key={a.dma_id}
          area={a}
          selected={a.dma_id === selectedId}
          onSelect={() => onSelect(a.dma_id)}
        />
      ))}
      <FitAndFollow areas={areas} selectedId={selectedId} reduceMotion={reduceMotion} />
    </MapContainer>
  );
}
