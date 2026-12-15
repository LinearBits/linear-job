import type { ReactElement } from 'react';
import { cn } from '@/lib/utils/cn';

/**
 * Small inline SVG scenes for Jobs empty states and first-run panels. Every
 * shape paints with the `.ji-*` classes in `jobs-design.css`, so a scene takes
 * the surrounding hue and Learn's light/dark surfaces with no props.
 */
export type JobsArt =
  | 'resume'
  | 'board'
  | 'search'
  | 'inbox'
  | 'calendar'
  | 'send'
  | 'chart'
  | 'hiring'
  | 'record'
  | 'target'
  | 'bell'
  | 'letter'
  | 'lock';

function Sparkle({
  x,
  y,
  r = 5,
  className = 'ji-hue-2',
}: {
  x: number;
  y: number;
  r?: number;
  className?: string;
}) {
  const k = r * 0.28;
  return (
    <path
      className={className}
      d={`M${x} ${y - r} L${x + k} ${y - k} L${x + r} ${y} L${x + k} ${y + k} L${x} ${y + r} L${x - k} ${y + k} L${x - r} ${y} L${x - k} ${y - k} Z`}
    />
  );
}

const SCENES: Record<JobsArt, () => ReactElement> = {
  resume: () => (
    <>
      <circle className="ji-wash" cx="80" cy="62" r="50" />
      <rect className="ji-paper" x="49" y="16" width="62" height="84" rx="7" />
      <circle className="ji-hue-soft" cx="63" cy="31" r="7" />
      <rect className="ji-hue" x="74" y="26" width="26" height="5" rx="2.5" />
      <rect className="ji-line" x="74" y="34" width="18" height="3" rx="1.5" />
      <rect className="ji-hue-soft" x="57" y="47" width="20" height="3.5" rx="1.75" />
      <rect className="ji-line-soft" x="57" y="54" width="46" height="3" rx="1.5" />
      <rect className="ji-line-soft" x="57" y="60" width="40" height="3" rx="1.5" />
      <rect className="ji-line-soft" x="57" y="66" width="44" height="3" rx="1.5" />
      <rect className="ji-hue-soft" x="57" y="76" width="16" height="3.5" rx="1.75" />
      <rect className="ji-line-soft" x="57" y="83" width="34" height="3" rx="1.5" />
      <circle className="ji-hue" cx="111" cy="88" r="13" />
      <path className="ji-ink-stroke" d="M105 88.5l4 4 8-8.5" />
      <Sparkle x={38} y={34} r={6} />
      <Sparkle x={124} y={30} r={4} className="ji-hue" />
    </>
  ),
  board: () => (
    <>
      <rect className="ji-wash" x="16" y="18" width="128" height="88" rx="16" />
      {[28, 66, 104].map((x, col) => (
        <g key={x}>
          <rect className="ji-line-soft" x={x} y="28" width="30" height="5" rx="2.5" />
          {Array.from({ length: 3 - col }, (_, row) => (
            <g key={row}>
              <rect className="ji-paper" x={x} y={40 + row * 20} width="30" height="15" rx="4" />
              <rect
                className="ji-line"
                x={x + 5}
                y={45 + row * 20}
                width="16"
                height="2.5"
                rx="1.25"
              />
              <rect
                className="ji-line-soft"
                x={x + 5}
                y={50 + row * 20}
                width="11"
                height="2.5"
                rx="1.25"
              />
            </g>
          ))}
        </g>
      ))}
      <g transform="rotate(-8 119 82)">
        <rect className="ji-hue" x="104" y="74" width="30" height="16" rx="4" />
        <rect className="ji-white" x="109" y="79" width="15" height="2.5" rx="1.25" opacity="0.9" />
        <rect className="ji-white" x="109" y="84" width="10" height="2.5" rx="1.25" opacity="0.6" />
      </g>
      <Sparkle x={138} y={20} r={5} />
    </>
  ),
  search: () => (
    <>
      <circle className="ji-wash" cx="76" cy="62" r="50" />
      <rect className="ji-paper" x="30" y="30" width="78" height="24" rx="6" />
      <rect className="ji-hue-soft" x="36" y="36" width="12" height="12" rx="3" />
      <rect className="ji-line" x="53" y="37" width="38" height="3.5" rx="1.75" />
      <rect className="ji-line-soft" x="53" y="44" width="26" height="3" rx="1.5" />
      <rect className="ji-paper" x="38" y="60" width="78" height="24" rx="6" />
      <rect className="ji-wash-2" x="44" y="66" width="12" height="12" rx="3" />
      <rect className="ji-line" x="61" y="67" width="34" height="3.5" rx="1.75" />
      <rect className="ji-line-soft" x="61" y="74" width="22" height="3" rx="1.5" />
      <circle className="ji-paper" cx="110" cy="70" r="15" />
      <circle className="ji-stroke" cx="110" cy="70" r="15" strokeWidth="4" />
      <path className="ji-stroke" d="M121 81l11 11" strokeWidth="6" />
      <Sparkle x={128} y={34} r={5} />
    </>
  ),
  inbox: () => (
    <>
      <circle className="ji-wash" cx="80" cy="64" r="48" />
      <rect className="ji-paper" x="38" y="38" width="84" height="58" rx="8" />
      <path className="ji-stroke" d="M40 42l40 28 40-28" strokeWidth="2.5" />
      <path className="ji-stroke-dash" d="M40 94l28-22M120 94L92 72" />
      <circle className="ji-hue" cx="120" cy="38" r="11" />
      <rect className="ji-white" x="118.5" y="32" width="3" height="8" rx="1.5" />
      <circle className="ji-white" cx="120" cy="44" r="1.6" />
      <Sparkle x={34} y={28} r={5} />
    </>
  ),
  calendar: () => (
    <>
      <circle className="ji-wash" cx="80" cy="62" r="50" />
      <rect className="ji-paper" x="40" y="24" width="80" height="76" rx="9" />
      <path className="ji-hue" d="M49 24h62a9 9 0 0 1 9 9v9H40v-9a9 9 0 0 1 9-9z" />
      <rect className="ji-hue-2" x="56" y="17" width="5" height="13" rx="2.5" />
      <rect className="ji-hue-2" x="99" y="17" width="5" height="13" rx="2.5" />
      {[0, 1, 2].map((row) =>
        [0, 1, 2, 3].map((col) => (
          <rect
            key={`${row}-${col}`}
            className={row === 1 && col === 2 ? 'ji-hue' : 'ji-line-soft'}
            x={50 + col * 16}
            y={50 + row * 15}
            width="11"
            height="10"
            rx="3"
          />
        )),
      )}
      <path className="ji-ink-stroke" d="M84.5 70l2.5 2.5 4.5-4.5" strokeWidth="1.8" />
      <Sparkle x={128} y={34} r={5} />
    </>
  ),
  send: () => (
    <>
      <circle className="ji-wash" cx="84" cy="62" r="48" />
      <path className="ji-stroke-dash" d="M22 92c18-4 30-14 44-26" strokeWidth="2" />
      <path className="ji-hue" d="M60 64l70-36-22 70-16-20z" />
      <path className="ji-hue-2" d="M92 78l38-50-50 44z" opacity="0.85" />
      <path className="ji-hue-soft" d="M92 78l-2 18 8-12z" />
      <Sparkle x={42} y={36} r={6} />
      <Sparkle x={136} y={88} r={4} className="ji-hue" />
    </>
  ),
  chart: () => (
    <>
      <rect className="ji-wash" x="18" y="20" width="124" height="86" rx="16" />
      {[34, 50, 42, 62, 56, 74].map((h, i) => (
        <rect
          key={i}
          className={i === 5 ? 'ji-hue' : 'ji-hue-soft'}
          x={34 + i * 17}
          y={96 - h}
          width="11"
          height={h}
          rx="3"
        />
      ))}
      <path className="ji-stroke" d="M39 58l17-10 17 6 17-18 17 8 17-16" strokeWidth="2.5" />
      <circle className="ji-paper" cx="124" cy="28" r="4" />
      <Sparkle x={140} y={46} r={5} />
    </>
  ),
  hiring: () => (
    <>
      <circle className="ji-wash" cx="80" cy="64" r="48" />
      <rect className="ji-paper" x="50" y="26" width="48" height="74" rx="6" />
      {[0, 1, 2, 3].map((row) =>
        [0, 1].map((col) => (
          <rect
            key={`${row}-${col}`}
            className="ji-line-soft"
            x={59 + col * 18}
            y={35 + row * 12}
            width="12"
            height="7"
            rx="2"
          />
        )),
      )}
      <rect className="ji-hue" x="67" y="84" width="14" height="16" rx="3" />
      <circle className="ji-hue-2" cx="116" cy="62" r="8" />
      <path className="ji-hue-2" d="M102 96a14 14 0 0 1 28 0z" />
      <circle className="ji-hue" cx="34" cy="70" r="7" />
      <path className="ji-hue" d="M22 98a12 12 0 0 1 24 0z" />
      <Sparkle x={124} y={30} r={5} className="ji-hue" />
    </>
  ),
  record: () => (
    <>
      <circle className="ji-wash" cx="80" cy="62" r="50" />
      <rect className="ji-paper" x="46" y="22" width="68" height="82" rx="8" />
      <rect className="ji-hue" x="64" y="16" width="32" height="12" rx="5" />
      {[0, 1, 2, 3].map((row) => (
        <g key={row}>
          <circle
            className={row < 3 ? 'ji-hue' : 'ji-line-soft'}
            cx="59"
            cy={44 + row * 15}
            r="5"
          />
          {row < 3 ? (
            <path
              className="ji-ink-stroke"
              d={`M56.6 ${44 + row * 15}l1.8 1.8 3.2-3.4`}
              strokeWidth="1.6"
            />
          ) : null}
          <rect
            className="ji-line"
            x="69"
            y={42 + row * 15}
            width={row % 2 ? 26 : 34}
            height="3.5"
            rx="1.75"
          />
        </g>
      ))}
      <Sparkle x={128} y={40} r={5} />
    </>
  ),
  target: () => (
    <>
      <circle className="ji-wash" cx="78" cy="64" r="48" />
      <circle className="ji-paper" cx="78" cy="64" r="34" />
      <circle className="ji-hue-soft" cx="78" cy="64" r="22" />
      <circle className="ji-paper" cx="78" cy="64" r="12" />
      <circle className="ji-hue" cx="78" cy="64" r="6" />
      <path className="ji-stroke" d="M80 62l34-30" strokeWidth="3" />
      <path className="ji-hue-2" d="M112 26l10-2-2 10-6 2z" />
      <Sparkle x={36} y={30} r={6} />
      <Sparkle x={128} y={92} r={4} className="ji-hue" />
    </>
  ),
  bell: () => (
    <>
      <circle className="ji-wash" cx="80" cy="62" r="48" />
      <path
        className="ji-hue"
        d="M80 26a24 24 0 0 0-24 24v16l-8 12h64l-8-12V50a24 24 0 0 0-24-24z"
      />
      <path className="ji-hue-2" d="M70 84a10 10 0 0 0 20 0z" />
      <path
        className="ji-stroke"
        d="M118 40a30 30 0 0 1 6 18M42 40a30 30 0 0 0-6 18"
        strokeWidth="2.5"
      />
      <rect className="ji-white" x="64" y="40" width="5" height="18" rx="2.5" opacity="0.45" />
      <Sparkle x={128} y={28} r={5} />
    </>
  ),
  letter: () => (
    <>
      <circle className="ji-wash" cx="80" cy="62" r="50" />
      <rect className="ji-paper" x="44" y="20" width="64" height="82" rx="7" />
      <rect className="ji-line" x="54" y="32" width="28" height="3.5" rx="1.75" />
      {[0, 1, 2, 3, 4].map((i) => (
        <rect
          key={i}
          className="ji-line-soft"
          x="54"
          y={44 + i * 8}
          width={i === 4 ? 26 : 44}
          height="3"
          rx="1.5"
        />
      ))}
      <path className="ji-stroke" d="M56 92c6-6 10 4 16-2s8-4 12 0" strokeWidth="2" />
      <g transform="rotate(40 118 70)">
        <rect className="ji-hue" x="112" y="40" width="10" height="44" rx="3" />
        <path className="ji-hue-2" d="M112 84h10l-5 10z" />
      </g>
      <Sparkle x={34} y={40} r={5} />
    </>
  ),
  lock: () => (
    <>
      <circle className="ji-wash" cx="80" cy="64" r="48" />
      <path className="ji-stroke" d="M64 56V46a16 16 0 0 1 32 0v10" strokeWidth="6" />
      <rect className="ji-hue" x="52" y="54" width="56" height="44" rx="10" />
      <circle className="ji-white" cx="80" cy="72" r="5" />
      <rect className="ji-white" x="78" y="74" width="4" height="12" rx="2" />
      <Sparkle x={124} y={36} r={5} />
    </>
  ),
};

export function JobsIllustration({ art, className }: { art: JobsArt; className?: string }) {
  const Scene = SCENES[art];
  return (
    <svg
      viewBox="0 0 160 120"
      className={cn('jobs-empty__art', className)}
      aria-hidden
      focusable="false"
    >
      <Scene />
    </svg>
  );
}
