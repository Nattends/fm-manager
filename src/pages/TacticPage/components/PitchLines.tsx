/** Marquages du terrain vertical, dans les proportions du terrain affiché. */
export function PitchLines({ ratio }: { ratio: number }) {
  const w = ratio * 100
  const mid = w / 2
  const innerW = w - 4
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${w} 100`}>
      {/* 5 couloirs verticaux discrets (demi-espaces tactiques) */}
      <g fill="none" stroke="rgba(143,191,171,0.09)" strokeWidth="0.3" strokeDasharray="1.8 1.8">
        {[1, 2, 3, 4].map((lane) => {
          const x = 2 + (innerW * lane) / 5
          return <line key={lane} x1={x} y1="2" x2={x} y2="98" />
        })}
      </g>
      <g fill="none" stroke="rgba(143,191,171,0.34)" strokeWidth="0.35">
        <rect x="2" y="2" width={innerW} height="96" />
        <line x1="2" y1="50" x2={w - 2} y2="50" />
        <circle cx={mid} cy="50" r="9" />
        <rect x={mid - 22} y="2" width="44" height="15" />
        <rect x={mid - 10} y="2" width="20" height="5.5" />
        <path d={`M ${mid - 7.5} 17 A 9 9 0 0 0 ${mid + 7.5} 17`} />
        <rect x={mid - 22} y="83" width="44" height="15" />
        <rect x={mid - 10} y="92.5" width="20" height="5.5" />
        <path d={`M ${mid - 7.5} 83 A 9 9 0 0 1 ${mid + 7.5} 83`} />
      </g>
      <g fill="rgba(143,191,171,0.38)">
        <circle cx={mid} cy="50" r="0.6" />
        <circle cx={mid} cy="12" r="0.5" />
        <circle cx={mid} cy="88" r="0.5" />
      </g>
    </svg>
  )
}
