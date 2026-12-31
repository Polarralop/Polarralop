// Draws the contribution graph in a thunderstorm: assets/graph-dark.svg and graph-light.svg.
// Lightning strikes the busiest days. Any failure exits before writing, so the last drawing stays up.
import { writeFile } from 'node:fs/promises';

const STRIKES = 6;
const LOOP = 9; // seconds
const CELL = 14;
const PAD = 10;
const GRID_Y = 118;
const HEIGHT = 230;
const LEVELS = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];

const THEMES = {
  dark: {
    sky: '#0d1117', cloud: '#1a212b', rain: '#3b4a5e', bolt: '#e8f2ff', glow: '#8ec1ff', struck: '#ffffff',
    cells: ['#161b22', '#1e3a66', '#2f62ad', '#60a5fa', '#cfe4ff'],
  },
  light: {
    sky: '#f6f8fa', cloud: '#cbd3dc', rain: '#9fb0c3', bolt: '#2563eb', glow: '#60a5fa', struck: '#0b2a6b',
    cells: ['#e4e8ed', '#bfdbfe', '#7fb2f8', '#3b7de0', '#173f8f'],
  },
};

const login = process.env.GITHUB_REPOSITORY_OWNER || 'Polarralop';
if (!process.env.GITHUB_TOKEN) fail('GITHUB_TOKEN is missing.');

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, 'User-Agent': 'profile-readme' },
  body: JSON.stringify({
    query: `query($login: String!) { user(login: $login) { contributionsCollection { contributionCalendar {
      weeks { contributionDays { weekday contributionCount contributionLevel } } } } } }`,
    variables: { login },
  }),
  signal: AbortSignal.timeout(20_000),
}).catch((error) => fail(`GitHub could not be reached: ${error.message}`));
const weeks = (await res.json().catch(() => ({}))).data?.user?.contributionsCollection?.contributionCalendar?.weeks;
if (!weeks?.length) fail(`GitHub returned no contribution graph (HTTP ${res.status}).`);

const days = weeks.flatMap(({ contributionDays }, week) =>
  contributionDays.map((day) => ({
    week,
    weekday: day.weekday,
    count: day.contributionCount,
    level: Math.max(0, LEVELS.indexOf(day.contributionLevel)),
  })),
);
// Show the rest of this week as empty, so the drawing only changes when the graph does.
for (let weekday = days.at(-1).weekday + 1; weekday < 7; weekday++) {
  days.push({ week: weeks.length - 1, weekday, count: 0, level: 0 });
}

for (const [name, theme] of Object.entries(THEMES)) {
  await writeFile(new URL(`../assets/graph-${name}.svg`, import.meta.url), draw(theme));
}
console.log(`Drew ${weeks.length} weeks with ${days.filter((day) => day.count).length} active days.`);

function draw(theme) {
  const random = seeded(7);
  const between = (min, max) => min + random() * (max - min);
  const width = weeks.length * CELL + PAD * 2 - 3;
  const left = (day) => PAD + day.week * CELL;
  const top = (day) => GRID_Y + day.weekday * CELL;
  const css = [
    `.rain{animation:rain .8s linear infinite}@keyframes rain{to{transform:translate(-60px,${HEIGHT + 40}px)}}`,
  ];

  const rain = Array.from({ length: 90 }, () =>
    `<path class="rain" style="animation-delay:-${between(0, 0.8).toFixed(2)}s" d="M${between(0, width + 60).toFixed(0)} -30l-5 22" opacity="${between(0.3, 0.9).toFixed(1)}"/>`);

  const cells = days.map((day) =>
    `<rect x="${left(day)}" y="${top(day)}" width="11" height="11" rx="2" fill="${theme.cells[day.level]}"/>`);

  // Busiest days, then shuffled so the storm jumps around instead of sweeping across.
  const struck = days.filter((day) => day.count).sort((a, b) => b.count - a.count).slice(0, STRIKES)
    .map((day) => ({ day, order: random() })).sort((a, b) => a.order - b.order);
  const strikes = struck.map(({ day }, i) => {
    const x = left(day) + 5.5;
    const y = top(day) + 5.5;
    const at = 0.3 + i * (LOOP / STRIKES) + between(-0.2, 0.2);
    const time = (seconds) => `${(((at + seconds) / LOOP) * 100).toFixed(2)}%`;
    css.push(
      `.bolt${i}{animation:bolt${i} ${LOOP}s linear infinite}@keyframes bolt${i}{0%,${time(0)}{opacity:0}${time(0.03)}{opacity:1}${time(0.1)}{opacity:.3}${time(0.16)}{opacity:1}${time(0.5)},to{opacity:0}}`,
      `.hit${i}{animation:hit${i} ${LOOP}s linear infinite}@keyframes hit${i}{0%,${time(0)}{opacity:0}${time(0.05)}{opacity:1}${time(0.95)},to{opacity:0}}`,
    );

    const startX = x + between(-50, 50);
    const steps = 12;
    const trunk = Array.from({ length: steps + 1 }, (_, step) => [
      startX + ((x - startX) * step) / steps + (step && step < steps ? between(-10, 10) : 0),
      ((y + 5) * step) / steps - 5,
    ]);
    const branches = [[3, -1], [5, 1], [7, -1]].map(([step, side]) => {
      const [bx, by] = trunk[step];
      const tail = [1, 2, 3, 4].map((n) => [bx + side * n * 9 + between(-4, 4), by + n * 10]);
      return `<path stroke-width="1" d="${line([trunk[step], ...tail])}"/>`;
    });
    return `<g class="flash hit${i}"><circle cx="${x}" cy="${y}" r="62" fill="url(#glow)"/><rect x="${x - 5.5}" y="${y - 5.5}" width="11" height="11" rx="2" fill="${theme.struck}"/></g>
<g class="flash bolt${i}" fill="none" stroke="${theme.bolt}" stroke-width="2.4" stroke-linejoin="round" filter="url(#blur)"><path d="${line(trunk)}"/>${branches.join('')}</g>`;
  });

  const clouds = Array.from({ length: Math.ceil(width / 62) + 1 }, (_, i) =>
    `<ellipse cx="${(i * 62 + between(-10, 10)).toFixed(0)}" cy="${between(-6, 6).toFixed(0)}" rx="70" ry="${between(20, 30).toFixed(0)}"/>`);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${HEIGHT}" width="${width}" height="${HEIGHT}" role="img" aria-label="Contribution graph in a thunderstorm">
<defs>
<clipPath id="frame"><rect width="${width}" height="${HEIGHT}" rx="6"/></clipPath>
<filter id="blur" x="-100%" y="-20%" width="300%" height="140%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<radialGradient id="glow"><stop offset="0" stop-color="${theme.glow}" stop-opacity=".55"/><stop offset="1" stop-color="${theme.glow}" stop-opacity="0"/></radialGradient>
</defs>
<style>
.flash{opacity:0}
@media (prefers-reduced-motion:no-preference){
${css.join('\n')}
}
</style>
<g clip-path="url(#frame)">
<rect width="${width}" height="${HEIGHT}" fill="${theme.sky}"/>
<g stroke="${theme.rain}">${rain.join('')}</g>
${cells.join('')}
${strikes.join('\n')}
<g fill="${theme.cloud}">${clouds.join('')}</g>
</g>
</svg>
`;
}

function line(points) {
  return `M${points.map(([x, y]) => `${x.toFixed(0)} ${y.toFixed(0)}`).join('L')}`;
}

// Same storm every run, so the files only change when the graph does.
function seeded(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function fail(message) {
  console.log(`::error::${message}`);
  process.exit(1);
}
