export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <path
        d="M16 20a6 6 0 0 1 6-6h20a6 6 0 0 1 6 6v16a6 6 0 0 1-6 6H30l-9 7v-7h1a6 6 0 0 1-6-6z"
        fill="currentColor"
      />
      <g stroke="var(--logo-wave, #6a55f5)" strokeWidth="3.2" strokeLinecap="round">
        <line x1="25" y1="25" x2="25" y2="31" />
        <line x1="32" y1="21" x2="32" y2="35" />
        <line x1="39" y1="25" x2="39" y2="31" />
      </g>
    </svg>
  );
}
