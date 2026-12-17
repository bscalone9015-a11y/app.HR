/** Icona di WorkShift Pro (la stessa dell'app sugli store): orologio con il turno e la spunta */
export function AppLogo({ className = 'h-10 w-10' }: { className?: string }) {
  return (
    <svg viewBox="0 0 1024 1024" className={`shrink-0 ${className}`} role="img" aria-label="WorkShift Pro">
      <defs>
        <linearGradient id="wsp-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3b93f5" />
          <stop offset="1" stopColor="#123f78" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="225" fill="url(#wsp-logo)" />
      <circle cx="512" cy="512" r="300" fill="none" stroke="#fff" strokeWidth="62" />
      <path d="M512 212A300 300 0 0 1 771.8 662" fill="none" stroke="#fbbf24" strokeWidth="62" strokeLinecap="round" />
      <path d="M382 512l92 92 180-186" fill="none" stroke="#fff" strokeWidth="72" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
