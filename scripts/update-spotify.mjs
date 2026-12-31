// Updates the Spotify parts of README.md: the playlist card, and the top 5 songs, artists
// and albums from about the last 4 weeks. If something fails, the last good version stays up.
import { readFile, writeFile } from 'node:fs/promises';

const PLAYLIST = 'https://open.spotify.com/playlist/5z3KzRfz3LZKy6RUKmjjsF';
const PERIOD = 'short_term'; // about 4 weeks. medium_term is about 6 months, long_term about a year.
const README = new URL('../README.md', import.meta.url);

await updatePlaylist().catch((error) => console.log(`::warning::Playlist card not updated: ${error.message}`));
await updateTop5().catch((error) => {
  console.log(`::error::${error.message}`);
  process.exitCode = 1;
});

async function updatePlaylist() {
  const { title, thumbnail_url: cover } = await getJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(PLAYLIST)}`);
  if (!title || !/^https:\/\/[\w.-]+\.(spotifycdn\.com|scdn\.co)\//.test(cover)) throw new Error('unexpected reply from Spotify.');
  await replaceBlock('playlist', `<p>
<a href="${PLAYLIST}"><img src="${escape(cover)}" width="72" align="middle" alt="${escape(title)} playlist cover"></a>
&nbsp;<a href="${PLAYLIST}"><b>${escape(title)}</b></a>
</p>`);
  console.log('Playlist card updated.');
}

async function updateTop5() {
  const { SPOTIFY_CLIENT_ID: id, SPOTIFY_CLIENT_SECRET: secret, SPOTIFY_REFRESH_TOKEN: refresh } = process.env;
  if (!id || !secret || !refresh) throw new Error('Spotify is not connected. Run: node scripts/spotify-login.mjs');

  const login = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh }),
    signal: AbortSignal.timeout(20_000),
  });
  const token = await login.json().catch(() => ({}));
  if (token.error === 'invalid_grant') {
    throw new Error('The Spotify login expired (it lasts 180 days). Run: node scripts/spotify-login.mjs');
  }
  if (!token.access_token) throw new Error(`Spotify login failed with HTTP ${login.status}.`);

  const top = (type, limit) =>
    getJson(`https://api.spotify.com/v1/me/top/${type}?time_range=${PERIOD}&limit=${limit}`, {
      Authorization: `Bearer ${token.access_token}`,
    }).then((body) => body.items ?? []);
  const [tracks, artists] = await Promise.all([top('tracks', 50), top('artists', 5)]);
  if (!tracks.length) {
    console.log('Spotify returned no top songs. Keeping the current lists.');
    return;
  }

  // Spotify has no top albums, so these are the albums the top songs come from, in song order.
  const albums = new Map();
  for (const { album } of tracks) if (album.album_type !== 'single' && !albums.has(album.id)) albums.set(album.id, album);

  const lists = [
    list('Songs', tracks.slice(0, 5), true),
    list('Artists', artists),
    list('Albums', [...albums.values()].slice(0, 5)),
  ].filter(Boolean);
  await replaceBlock('top5', lists.join('\n'));
  console.log(`Top 5 updated: ${lists.length} lists.`);
}

// The shared name makes the browser close one list when another opens.
function list(title, items, open = false) {
  if (!items.length) return '';
  const rows = items.map((item) => {
    const url = item.external_urls?.spotify ?? '';
    if (!url.startsWith('https://open.spotify.com/')) throw new Error('Spotify returned an unexpected link.');
    const by = item.artists ? ` · ${escape(item.artists.map((artist) => artist.name).join(', '))}` : '';
    return `<li><a href="${escape(url)}">${escape(item.name)}</a>${by}</li>`;
  });
  return `<details name="top5"${open ? ' open' : ''}>
<summary><b>${title}</b></summary>
<ol>
${rows.join('\n')}
</ol>
</details>`;
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${new URL(url).pathname} failed with HTTP ${res.status}.`);
  return res.json();
}

async function replaceBlock(name, html) {
  const readme = await readFile(README, 'utf8');
  const start = readme.match(new RegExp(`<!-- ${name}:start.*?-->`));
  const from = start ? start.index + start[0].length : -1;
  const to = readme.indexOf(`<!-- ${name}:end -->`, from);
  if (!start || to < 0) throw new Error(`The ${name} markers are missing from README.md.`);
  await writeFile(README, `${readme.slice(0, from)}\n${html}\n${readme.slice(to)}`);
}

function escape(text) {
  return text.replace(/\s+/g, ' ').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
