import { forwardRef, useId } from 'react';
import type { BotLook, MascotConfig, MascotMood } from '../../lib/botLooks';
import Mascot from '../Mascot';
import arcade from '../scenery/portrait-arcade.png';
import bay from '../scenery/portrait-bay.png';
import lookout from '../scenery/portrait-lookout.png';
import orbit from '../scenery/portrait-orbit.png';

export const portraitPrints: Partial<Record<BotLook['scene'], string>> = { arcade, bay, lookout, orbit };

const books = ['#dd9454', '#7f4842', '#739b91', '#385f63', '#ce6b4c', '#e2c68c', '#588699'];
function Bookcase({ side }: { side: number }) {
  return <g transform={side ? 'translate(300 0) scale(-1 1)' : undefined}>
    <path d="M0 0H68V211H0Z" fill="#462e34"/>
    {[46, 99, 152, 205].map((y, j) => (
      <g key={y} transform={`translate(-8 ${y})`}>
        {Array.from({length: 7}, (_, i) => {
          const a = i * 5 + j * 3 + side * 4;
          const height = 27 + a * 7 % 18;
          return <g key={i} transform={`translate(${i * 10} ${-height})`}>
            <rect width="9" height={height} rx="1.3" fill={books[(a + j) % books.length]}/>
            <path d="M1 4H8M1 7H8" stroke="#ffe3ae" opacity=".58" strokeWidth={i % 3 ? 1 : 2}/>
            {i % 2 === j % 2 && <circle cx="4.5" cy={height - 7} r="2" fill="#edd3a0" opacity=".58"/>}
          </g>;
        })}
        <path d="M0 0H74V7H0Z" fill="#81503f"/>
        <path d="M0 1H74" stroke="#bd794e" strokeWidth="2"/>
      </g>
    ))}
    <path d="M61 0H75V210H61Z" fill="#955843"/>
    <path d="M70 0V210" stroke="#d69059" strokeWidth="4"/>
  </g>;
}

function Library({ sky }: { sky: string }) {
  return <>
    <rect width="300" height="300" fill="#63413b"/>
    <path d="M70 210V81A80 80 0 0 1 230 81V210Z" fill={`url(#${sky})`} stroke="#f4b669" strokeWidth="9"/>
    <circle cx="188" cy="62" r="26" fill="#fff0b5"/>
    <path d="M70 135L121 74L191 148L215 100L235 126V221H70Z" fill="#bf9692"/>
    <path d="M70 154L100 125L125 145L186 91L238 151V215H65Z" fill="#71818a"/>
    <path d="M150 0V200M70 84H230" fill="none" stroke="#aa6e4e" strokeWidth="5"/>
    <Bookcase side={0}/><Bookcase side={1}/>
    <path d="M0 196H300V300H0Z" fill="#b67350"/>
    <path d="M0 202H300V300H0Z" fill="#dfa46c"/>
    <path d="M0 226H300M0 267H300M26 202L-55 300M270 202L343 300M94 202L60 300M206 202L240 300" stroke="#c38052" strokeWidth="1.5"/>
    <path d="M83 218H137M39 251H84M226 216H277M107 277H187M14 287H36M266 291H300" stroke="#f7ca8a" strokeWidth="3" strokeLinecap="round"/>
    <g transform="translate(28 192)">
      <ellipse cy="33" rx="30" ry="6" fill="#a96745"/>
      <g fill="#467859" stroke="#2e584d" strokeWidth="1.5">
        <path d="M0 6Q-37 3 -31 -28Q-6 -27 0 6Z"/>
        <path d="M-3 4Q-27 -31 -3 -53Q19 -30 -3 4Z" fill="#82a65e"/>
        <path d="M-2 6Q3 -33 34 -33Q36 -4 -2 6Z" fill="#719a54"/>
      </g>
      <path d="M-2 8L-4 -36M-2 6L24 -22M-2 6L-22 -18" fill="none" stroke="#335743" strokeWidth="2"/>
      <path d="M-21 0L-15 30Q0 36 15 30L21 0Z" fill="#a64c37"/>
      <rect x="-24" y="-2" width="48" height="9" rx="3" fill="#da714c"/>
      <path d="M-17 15H17" stroke="#f5b57d" strokeWidth="4"/>
    </g>
    {['#426e68','#933c37','#cc7645'].map((fill,i) => <g key={fill} transform={`translate(${229+i*5} ${245-i*20}) rotate(${i === 1 ? 3 : -2})`}>
      <rect width="86" height="21" rx="5" fill={fill}/>
      <path d="M10 4H85V17H10Q4 10 10 4Z" fill="#ffdda4"/>
      <path d="M20 10H70" stroke="#ce9464" strokeWidth="2"/>
      {i === 2 && <path d="M24 11H35V33L29 29L24 33Z" fill="#367975"/>}
    </g>)}
  </>;
}

function Hills({ night, sky }: { night: boolean; sky: string }) {
  return <>
    <rect width="300" height="300" fill={`url(#${sky})`}/>
    {night ? <>
      <path d="M67 25A26 26 0 1 0 89 61A27 27 0 0 1 67 25Z" fill="#fff4c7"/>
      <path d="M191 48L216 21L237 40L278 27L247 65Z" fill="none" stroke="#b9b2f4" strokeWidth=".8" opacity=".55"/>
      {[[191,48],[216,21],[237,40],[278,27],[247,65],[123,32],[97,82],[27,100],[18,18],[275,99]].map(([x,y],i) =>
        <path key={x} transform={`translate(${x} ${y}) scale(${i%3===0?1:.65})`} d="M0 -6L1 -1L5 0L1 1L0 6L-1 1L-5 0L-1 -1Z" fill="#fffbe5"/>)}
      {Array.from({length:42},(_,i) => <circle key={i} cx={i*83%300} cy={i*61%125} r={i%4===0?1.3:.65} fill="#f7edff"/>)}
    </> : <>
      <circle cx="228" cy="59" r="34" fill="#fff3ac"/>
      <path d="M-5 74Q-4 57 19 57A28 28 0 0 1 74 60Q95 54 110 74ZM175 89Q186 73 211 79Q221 56 247 72Q275 48 305 70V89Z" fill="#fffdf1"/>
      <path d="M109 32q6 -3 11 4q4 -8 11 -7M133 47q5 -4 9 2q2 -5 7 -6" stroke="#48788f" fill="none" strokeWidth="2" strokeLinecap="round"/>
    </>}
    <path d="M0 126L44 93L80 126L161 78L233 137L267 99L300 130V210H0Z" fill={night?'#625e9c':'#91b6b1'}/>
    <path d="M20 111L44 93L62 110L43 103L35 109L33 104ZM127 98L161 78L193 105L157 95L153 102L147 93ZM245 122L267 99L282 115L266 110L266 114Z" fill={night?'#a39cce':'#e1ebd5'}/>
    <path d="M0 132Q71 135 161 180Q261 124 300 131V205H0Z" fill={night?'#3d447e':'#72a874'}/>
    <path d="M0 166H300V237H0Z" fill={night?'#6767aa':'#87ced4'}/>
    <path d="M0 166H300M33 176H85M230 180H292M56 193H116M148 183H199M193 202H248M13 210H111" stroke={night?'#ad94d8':'#e1f4df'} strokeWidth="3"/>
    {[0,20,38,256,287,303].map((x,i)=><path key={x} transform={`translate(${x} 215) scale(${[1.2,.95,.7,.8,1.19,.95][i]})`}
      d="M0 -91L-17 -51H-10L-24 -26H-14L-29 -4H29L14 -26H24L10 -51H17Z" fill={night?'#23305a':'#2d7362'}/>)}
    <path d="M0 209Q65 189 155 206T300 202V300H0Z" fill={night?'#303358':'#91c667'}/>
    <path d="M0 251Q33 241 115 268T300 249V300H0Z" fill={night?'#242948':'#5fa25b'}/>
    {Array.from({length:24},(_,i) => <g key={i} transform={`translate(${i*41%296} ${(i*29%51)+246})`}>
      <path d="M0 0L-4 -7L0 -5L3 -12L3 0Z" fill={night?'#55578b':'#498553'}/>
      {i%2===0 && <circle cx="3" cy="-11" r="2.8" fill={i%3===0?'#ffd887':night?'#ac9af1':'#fffbee'}/>}
    </g>)}
  </>;
}

function Scene({ scene }: { scene: BotLook['scene'] }) {
  const sky = 'sky-' + useId().replace(/[^a-zA-Z0-9]/g, '');
  if (portraitPrints[scene]) return <image width={300} height={300} href={portraitPrints[scene]} style={{ imageRendering: 'pixelated' }}/>;
  if (scene === 'studio') return <>
    <rect width="300" height="300" fill="#efdfc6"/>
    <circle cx="150" cy="141" r="112" fill="#ed9a70"/>
    <path d="M0 213H300V300H0Z" fill="#ffefd7"/>
    <ellipse cx="150" cy="244" rx="108" ry="24" fill="#d39b76"/>
    <ellipse cx="150" cy="236" rx="108" ry="24" fill="#fff9e9"/>
  </>;
  const night = scene === 'moonlight';
  return <>
    <defs>
      <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
        <stop stopColor={night?'#17254f':'#67bada'}/>
        <stop offset=".63" stopColor={night?'#ed9cc3':'#ffedb4'}/>
      </linearGradient>
    </defs>
    {scene === 'library' ? <Library sky={sky}/> : <Hills sky={sky} night={night}/>}
  </>;
}

// Reuse the portrait for the editor, Home and PNG downloads.
export const Portrait = forwardRef<SVGSVGElement, { bot: MascotConfig; mood: MascotMood; still?: boolean }>(
  function Portrait({ bot, mood, still }, ref) {
    return <svg ref={ref} width="300" height="300" viewBox="0 0 300 300" className="bot-portrait">
      <g data-background=""><Scene scene={bot.scene ?? 'library'}/></g>
      <g transform={bot.scene === 'arcade' ? 'translate(66 36) scale(.74)' : 'translate(37 42)'}>
        <Mascot config={bot} mood={mood} size={226} preview still={still}/>
      </g>
    </svg>;
  });
