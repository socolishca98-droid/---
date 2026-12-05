// Decorative transport network. It is deliberately not a map or live GPS data.
export function AmbientNetwork() {
  return (
    <svg
      className="lm-network"
      viewBox="0 0 480 1000"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="lm-network-warm" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#e9bb84" stopOpacity="0.05" />
          <stop offset="0.48" stopColor="#e9bb84" stopOpacity="0.75" />
          <stop offset="1" stopColor="#e9bb84" stopOpacity="0.08" />
        </linearGradient>
        <linearGradient id="lm-network-cool" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#87b7dc" stopOpacity="0.08" />
          <stop offset="0.55" stopColor="#87b7dc" stopOpacity="0.7" />
          <stop offset="1" stopColor="#87b7dc" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      {/* A stylised network rather than locations of actual vehicles. */}
      <path
        className="lm-network-track lm-network-track--warm"
        d="M-48 270 C40 257 69 335 147 326 S249 226 334 252 412 372 538 340"
      />
      <path
        className="lm-network-flow lm-network-flow--warm"
        d="M-48 270 C40 257 69 335 147 326 S249 226 334 252 412 372 538 340"
      />
      <path
        className="lm-network-track lm-network-track--cool"
        d="M-65 688 C37 649 84 741 172 701 S255 563 348 591 429 681 548 646"
      />
      <path
        className="lm-network-flow lm-network-flow--cool"
        d="M-65 688 C37 649 84 741 172 701 S255 563 348 591 429 681 548 646"
      />
      <path className="lm-network-branch" d="M147 326 C132 412 201 463 172 551 S126 635 172 701" />
      <path className="lm-network-branch" d="M334 252 C378 198 401 158 491 145" />

      <g className="lm-network-node lm-network-node--warm">
        <circle cx="147" cy="326" r="12" />
        <circle cx="147" cy="326" r="3" />
      </g>
      <g className="lm-network-node lm-network-node--warm lm-network-node--delay">
        <circle cx="334" cy="252" r="9" />
        <circle cx="334" cy="252" r="2.5" />
      </g>
      <g className="lm-network-node lm-network-node--cool">
        <circle cx="172" cy="701" r="11" />
        <circle cx="172" cy="701" r="3" />
      </g>
      <g className="lm-network-node lm-network-node--cool lm-network-node--delay">
        <circle cx="348" cy="591" r="8" />
        <circle cx="348" cy="591" r="2.5" />
      </g>
    </svg>
  )
}
