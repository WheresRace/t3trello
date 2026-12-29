// Original, offline portraits for the five practice accounts. Live boards use GitHub avatars.
const faces = [
  ["#89ddcd", "#d88961", "#442932", "#265d65"],
  ["#ffc284", "#f1b68b", "#603640", "#7f416c"],
  ["#b4a5f9", "#9e5847", "#242136", "#fcb364"],
  ["#91c7fa", "#ffcda1", "#27273a", "#6371b6"],
  ["#f7acbc", "#bf7554", "#3e2930", "#185e67"],
];
export function Portrait({ login }: { login: string }) {
  const n = Math.max(0, ["alex", "nina", "jay", "mika", "sam"].indexOf(login));
  const [bg, skin, hair, shirt] = faces[n]!;
  return (
    <svg viewBox="0 0 72 72" className="tt-portrait" aria-hidden="true">
      <circle cx="36" cy="36" r="36" fill={bg} />
      {n % 2 === 1 && <path d="M13 56 Q10 33 16 22 Q23 6 39 9 Q60 10 58 39 L61 56 Z" fill={hair} />}
      <path d="M7 76 Q9 53 33 52 Q64 52 65 76" fill={shirt} />
      <path d="M30 46v9q7 9 13 0v-9" fill={skin} />
      <path d="M30 48q7 9 13 1v-5H30" opacity=".17" />
      <g fill={skin}>
        <circle cx="20" cy="36" r="4" />
        <circle cx="52" cy="36" r="4" />
        <rect x="20" y="14" width="32" height="38" rx="15" />
      </g>
      {n === 0 ? (
        <path
          fill={hair}
          d="M18 33Q9 21 22 17Q19 7 35 10Q47 3 51 14Q62 18 53 33L48 23Q32 30 24 24Z"
        />
      ) : n === 1 ? (
        <path fill={hair} d="M18 39Q9 9 38 9Q61 9 54 37Q49 33 40 20Q34 29 18 33Z" />
      ) : n === 2 ? (
        <g fill={hair}>
          {[0, 1, 2, 3, 4].map((i) => (
            <circle key={i} cx={20 + i * 8} cy={i === 0 || i === 4 ? 22 : 16} r="8" />
          ))}
        </g>
      ) : n === 3 ? (
        <path fill={hair} d="M18 33Q11 10 36 10Q57 9 55 36L48 22L43 29L33 24L34 28L23 26Z" />
      ) : (
        <path
          fill={hair}
          d="M18 32Q10 21 23 13Q34 5 52 13Q57 20 53 31L48 24L48 19Q35 23 23 22L21 32Z"
        />
      )}
      <g stroke="#301f2c" strokeWidth="2.2" strokeLinecap="round" fill="none">
        <path d="M29 34v1m14-1v1" />
        <path d="M33 43q3.8 3.2 7-.5" strokeWidth="1.6" />
        {(n === 0 || n === 3) && (
          <g strokeWidth="1.5">
            <circle cx="28.5" cy="34" r="5.7" />
            <circle cx="43.5" cy="34" r="5.7" />
            <path d="M34 34h4" />
          </g>
        )}
      </g>
      {n === 4 && (
        <path fill={hair} d="M21 37Q27 48 30 43Q36 52 43 43Q49 45 51 36Q50 54 36 54Q22 53 21 37" />
      )}
      <path d="M24 55Q36 70 48 55" fill="none" stroke="white" strokeOpacity=".42" strokeWidth="2" />
    </svg>
  );
}
