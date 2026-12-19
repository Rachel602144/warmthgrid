export function LogoMark({ className = 'h-7 w-7' }: { className?: string }) {
  // 3x3 grid, one warm cell: one bundle, one claim.
  const cells = Array.from({ length: 9 }, (_, i) => i);
  return (
    <svg viewBox="0 0 30 30" className={className} aria-hidden="true">
      <rect width="30" height="30" rx="8" fill="#0b1b2b" />
      {cells.map((i) => {
        const x = 6 + (i % 3) * 6.5;
        const y = 6 + Math.floor(i / 3) * 6.5;
        return <rect key={i} x={x} y={y} width="5" height="5" rx="1.4" fill={i === 4 ? '#e8a33d' : '#3b4f63'} />;
      })}
    </svg>
  );
}

export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <LogoMark />
      <span className={`text-[17px] font-semibold tracking-tight ${dark ? 'text-white' : 'text-ink'}`}>WarmthGrid</span>
    </span>
  );
}
