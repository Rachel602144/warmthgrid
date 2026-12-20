'use client';

import 'leaflet/dist/leaflet.css';
import type { LatLngBoundsExpression, PathOptions } from 'leaflet';
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip } from 'react-leaflet';
import { STATUS, itemLabel } from '@/lib/format';
import type { Board, ItemType, TaskStatus } from '@/lib/types';

const RUN_STYLE: Record<Exclude<TaskStatus, 'CANCELLED'>, PathOptions> = {
  OPEN: { color: '#6b7f92', weight: 2, dashArray: '6 6' },
  CLAIMED: { color: '#e8a33d', weight: 3 },
  PICKED_UP: { color: '#2a4f9e', weight: 4 },
  DELIVERED: { color: '#1d7356', weight: 2, opacity: 0.45 },
};
const URGENCY_COLOR: Record<number, string> = { 3: '#c8472a', 2: '#e8a33d', 1: '#6b7f92' };

/**
 * Live map of the drive: collection points (navy), shelters (colour = urgency, size = unmet need)
 * and every run as a line coloured by status. Straight lines, not routes.
 * Basemap: CARTO light tiles on OpenStreetMap data (attribution shown on the map).
 */
export default function RunMap({ board, item }: { board: Board; item: ItemType }) {
  const places = [...board.points, ...board.shelters];
  if (!places.length) return null;
  const bounds: LatLngBoundsExpression = places.map((p) => [p.lat, p.lng] as [number, number]);
  const points = new Map(board.points.map((p) => [p.id, p]));
  const shelters = new Map(board.shelters.map((s) => [s.id, s]));
  const runs = board.tasks.filter((t) => t.item === item && t.status !== 'CANCELLED');

  return (
    <div className="isolate overflow-hidden rounded-2xl border border-line bg-white">
      <MapContainer
        bounds={bounds}
        boundsOptions={{ padding: [36, 36] }}
        scrollWheelZoom={false}
        className="h-[340px] w-full"
        aria-label="Map of collection points, shelters and runs"
      >
        <TileLayer
          url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
          subdomains="abcd"
          maxZoom={19}
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
        />
        {runs.map((t) => {
          const p = points.get(t.pointId);
          const s = shelters.get(t.shelterId);
          if (!p || !s) return null;
          return (
            <Polyline key={t.id} positions={[[p.lat, p.lng], [s.lat, s.lng]]} pathOptions={RUN_STYLE[t.status as keyof typeof RUN_STYLE]}>
              <Tooltip sticky>
                {t.qty} {itemLabel(t.item, t.qty)} · {STATUS[t.status].label}
                {t.volunteerName ? ` · ${t.volunteerName}` : ''}
              </Tooltip>
            </Polyline>
          );
        })}
        {board.shelters.map((s) => {
          const need = board.needs.find((n) => n.shelterId === s.id && n.item === item);
          const unmet = Math.max(0, need?.open ?? 0);
          const color = URGENCY_COLOR[s.urgency];
          return (
            <CircleMarker
              key={s.id}
              center={[s.lat, s.lng]}
              radius={7 + Math.min(11, Math.sqrt(unmet) * 1.4)}
              pathOptions={{ color, fillColor: color, fillOpacity: 0.3, weight: 2 }}
            >
              <Tooltip direction="top">
                {s.name}: {unmet} {itemLabel(item)} unmet
              </Tooltip>
            </CircleMarker>
          );
        })}
        {board.points.map((p) => {
          const st = board.stock.find((x) => x.pointId === p.id && x.item === item);
          return (
            <CircleMarker key={p.id} center={[p.lat, p.lng]} radius={7} pathOptions={{ color: '#0b1b2b', fillColor: '#0b1b2b', fillOpacity: 0.95, weight: 2 }}>
              <Tooltip direction="top">
                {p.name}: {st?.available ?? 0} {itemLabel(item)} available
              </Tooltip>
            </CircleMarker>
          );
        })}
      </MapContainer>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-xs text-ink-soft">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-ink" /> Collection point</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-2 border-ember bg-ember-soft" /> Shelter (colour = urgency, size = unmet)</span>
        <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-mute" /> Planned</span>
        <span className="flex items-center gap-1.5"><span className="w-5 border-t-[3px] border-wool" /> Claimed</span>
        <span className="flex items-center gap-1.5"><span className="w-5 border-t-4 border-[#2a4f9e]" /> On the way</span>
        <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-pine/60" /> Delivered</span>
      </div>
    </div>
  );
}
