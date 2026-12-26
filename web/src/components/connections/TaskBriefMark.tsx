// A tabbed folder keeps the reference bundle distinct from the plain task list.
export default function TaskBriefMark() {
  return <span aria-hidden className="set-task-folio">
    <svg viewBox="0 0 40 40" width="40" height="40" shapeRendering="crispEdges" fill="#30233f">
      <path d="M3 9h2V7h11v2h2v2h17v2h2v21h-2v2H4v-2H2V11h1z"/>
      <path fill="#e9854d" d="M4 10h1V9h10v2h2v2h18v20H4z"/>
      <path fill="#ffdf88" d="M4 10h11v2H4zm0 2h2v13H4z"/>
      <g className="set-task-papers">
        <path d="M14 7h5V4h12v2h2v2h2v21H14z"/>
        <path fill="#88d4ef" d="M20 5h10v4h4v16H20z"/>
        <path fill="#4684bd" d="M30 6h2v2h-2zM24 11h8v2h-8zm0 4h6v2h-6z"/>
        <path d="M7 9h4V7h14v2h2v20H7z"/>
        <path fill="#fff5d9" d="M8 10h4V8h13v2h1v18H8z"/>
        <path fill="#15ae98" d="M10 12h4v4h-4zm0 6h4v4h-4z"/>
        <path fill="#725677" d="M16 13h7v2h-7zm0 6h6v2h-6z"/>
        <path fill="#ff6669" d="M21 7h3v5h-1v-1h-1v1h-1z"/>
      </g>
      <path d="M2 19h6v2h12v-2h2v-2h15v2h2v6h-1v5h-1v4h-2v2H4v-2H3v-7H2z"/>
      <path fill="#ffb151" d="M4 21h3v2h14v-2h2v-2h13v1h1v4h-1v5h-1v4H5v-7H4z"/>
      <path fill="#ffe49a" d="M4 21h3v2H4zm3 2h14v2H7zm14-2h2v2h-2zm2-2h13v2H23z"/>
      <path fill="#d76b43" d="M5 31h28v-3h2v5H5zm2 2h26v1H7zm27-9h2v4h-2z"/>
      <path fill="#8c4145" d="M9 27h9v3H9z"/>
      <path fill="#fff9da" d="M9 26h8v3H9z"/>
      <path fill="#15ae98" d="M26 19h5v10h-1v-1h-1v-1h-1v1h-1v1h-1z"/>
      <path fill="#64f2c5" d="M26 19h5v2h-5z"/>
      <path fill="#f28750" d="M6 2h1v2h2v1H7v2H6V5H4V4h2z"/>
      <path fill="#24c89d" d="M36 3h1v2h2v1h-2v2h-1V6h-2V5h2z"/>
    </svg>
  </span>;
}
