// Marks correspond to watches on this page. No signal when the list is
// loading. The number and controls stay available when scenery is hidden.
const dots = [[33,18],[20,27],[21,14],[31,30],[39,24],[13,19],[27,22],[25,33],[35,11],[14,29]];
export default function WatchRadar({ count }: { count: number }) {
  return <svg viewBox="0 0 64 54" shapeRendering="crispEdges" className="set-watch-radar" aria-hidden>
    <path fill="#241936" d="M13 3h4v2h35v2h4v2h2v32h-3v5h5v2h3v5H3v-5h3v-2h4v-5H7V10h2V7h3V5h1Z"/>
    <path fill="#ef8c43" d="M13 6h36v2h5v2h2v28h-3v3H11v-3H9V11h2V8h2Z"/>
    <path fill="#ffdb90" d="M13 6h36v2H13zm-2 2h3v3h-3zm-2 3h2v23H9zm37 0h7v3h-7Z"/>
    <path fill="#a64843" d="M54 12h2v26h-3v3H11v-3h38v-2h5zm-8 17h6v8h-6Z"/>
    <path fill="#4d2442" d="M14 9h28v2h2v24h-2v2H14v-2h-2V11h2Zm32 7h7v11h-7Z"/>
    <path fill="#12323b" d="M16 11h24v2h2v20h-2v2H16v-2h-2V13h2Z"/>
    <g stroke="#377474" fill="none">
      <ellipse cx="28" cy="23" rx="12" ry="10"/>
      <ellipse cx="28" cy="23" rx="7" ry="6"/>
      <path d="M28 11v24M14 23h28"/>
    </g>
    <path fill="#51a399" d="M15 13h10v1H15zm0 2h4v1h-4Z"/>
    {count > 0 && <g stroke="#67ecd3" className="set-watch-sweep">
      <path d="M28 23l9 -7"/>
      <path opacity=".38" strokeWidth="3" d="M28 23l6 -8"/>
    </g>}
    {dots.slice(0, count).map(([x,y],i) => <g key={i} transform={'translate(' + x + ' ' + y + ')'}>
      <path fill="#74ffb8" opacity=".48" d="M-1 -2h3v1h1v3h-1v1h-3V2h-1v-3h1Z"/>
      <path fill="#fffba2" d="M-1 -1h3v3h-3Z"/>
    </g>)}
    <path fill={count ? '#afffbc' : '#90444e'} d="M47 18h5v3h-5Z"/>
    <path fill="#ffcc76" d="M47 23h5v2h-5zm0 6h4v2h-4zm0 4h4v2h-4Z"/>
    <path fill="#6b3760" d="M12 42h41v3H12ZM5 49h55v2H5Z"/>
    <path fill="#b3615d" d="M9 47h46v2H9Z"/>
    <path fill="#ffe7ac" d="M14 47h5v1h-5zm7 0h5v1h-5zm7 0h5v1h-5z"/>
  </svg>;
}
