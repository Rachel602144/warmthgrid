export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const km = (n: number) => `${n.toFixed(1)} km`;

export const itemLabel = (item: string, qty?: number) => (qty === 1 ? item : `${item}s`);

export function timeAgo(iso: string | number) {
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(t).toLocaleDateString();
}

export const URGENCY = {
  3: { label: 'High urgency', cls: 'bg-ember-soft text-ember' },
  2: { label: 'Medium', cls: 'bg-wool-soft text-wool-deep' },
  1: { label: 'Low', cls: 'bg-frost text-ink-soft' },
} as const;

export const STATUS = {
  OPEN: { label: 'Open', cls: 'bg-frost text-ink' },
  CLAIMED: { label: 'Claimed', cls: 'bg-wool-soft text-wool-deep' },
  PICKED_UP: { label: 'On the way', cls: 'bg-[#e4ecfb] text-[#2a4f9e]' },
  DELIVERED: { label: 'Delivered', cls: 'bg-pine-soft text-pine' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-[#eef0f2] text-mute' },
} as const;
