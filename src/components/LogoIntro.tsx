// The Relay mark: soft squares melted into an R, with one loose pixel being handed over. Its gradient is a working day,
// peach in the morning and magenta at dusk. The public site draws the same outline.
import { useId } from 'react';

export const DAY: [at: number, color: string][] = [[0, '#ffb880'], [0.26, '#ff7c38'], [0.45, '#fa5f31'], [0.62, '#f14344'], [0.8, '#de3762'], [1, '#d95a8e']];
const MARK = 'M17 0H39Q56 0 56 17V51Q57 70 75 70H90Q108 70 108 52V18Q108 0 126 0H201Q219 0 219 18V50Q221 70 240 70H279Q299 70 299 90V131Q299 150 280 150H237Q219 150 219 168V185Q220 203 238 203H279Q299 203 299 223V254Q299 274 279 274H234Q214 274 214 254V227Q214 207 195 207H139Q121 207 121 226V254Q121 274 101 274H61Q43 274 43 256V92Q43 83 48 75Q44 65 32 65H17Q0 65 0 48V17Q0 0 17 0ZM120 80Q103 80 103 97V138Q103 155 120 155H179Q196 155 196 138V97Q196 80 179 80Z';

export const DayPaint = ({ id }: { id: string }) => <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">{DAY.map(([at, color]) => <stop key={at} offset={at} stopColor={color} />)}</linearGradient>;

export function LogoMark({ size = 28 }: { size?: number }) {
  const id = useId();
  return (
    <svg className="rl-mark" width={size} height={size} viewBox="-1 -13.5 301 301" aria-hidden>
      <defs><DayPaint id={id} /></defs>
      <path d={MARK} fill={`url(#${id})`} fillRule="evenodd" />
    </svg>
  );
}
