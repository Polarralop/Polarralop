// Connects Spotify: opens the login page, then saves the three values the daily
// workflow needs as GitHub Actions secrets. Nothing is printed or written to disk.
// Run it again whenever the login expires (every 180 days).
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const REPO = 'Polarralop/Polarralop';
const REDIRECT = 'http://127.0.0.1:8888/callback';

if (spawnSync('gh', ['auth', 'status'], { stdio: 'ignore' }).status !== 0) {
  stop('Sign in to GitHub first: gh auth login');
}

console.log(`In your Spotify app's settings, the redirect URI must be exactly:\n  ${REDIRECT}\n`);
const id = await ask('Client ID: ');
const secret = await ask('Client secret (hidden): ', true);
if (!id || !secret) stop('Both values are needed.');

const state = randomBytes(16).toString('hex');
const loginUrl = `https://accounts.spotify.com/authorize?${new URLSearchParams({
  client_id: id,
  response_type: 'code',
  redirect_uri: REDIRECT,
  scope: 'user-top-read',
  state,
})}`;

const code = await waitForCode();
const res = await fetch('https://accounts.spotify.com/api/token', {
  method: 'POST',
  headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` },
  body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT }),
});
const token = await res.json().catch(() => ({}));
if (!token.refresh_token) stop(`Spotify refused the login (HTTP ${res.status}). Check the client ID and secret.`);

for (const [name, value] of Object.entries({
  SPOTIFY_CLIENT_ID: id,
  SPOTIFY_CLIENT_SECRET: secret,
  SPOTIFY_REFRESH_TOKEN: token.refresh_token,
})) {
  const saved = spawnSync('gh', ['secret', 'set', name, '--repo', REPO], {
    input: value,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  if (saved.status !== 0) stop(`Could not save ${name}.`);
}
console.log('\nConnected. Update the README now with: gh workflow run daily.yml');
process.exit(0);

function waitForCode() {
  return new Promise((resolve) => {
    const server = createServer((req, response) => {
      const url = new URL(req.url, REDIRECT);
      if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) {
        response.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get('code');
      response.end(code ? 'Connected. You can close this tab.' : 'Login cancelled.');
      server.close();
      if (!code) stop('Login cancelled.');
      resolve(code);
    });
    server.on('error', (error) => stop(`Could not listen on port 8888: ${error.message}`));
    server.listen(8888, '127.0.0.1', () => {
      console.log(`\nOpening Spotify. If no page appears, open this link:\n${loginUrl}\n`);
      const [command, ...args] = {
        win32: ['rundll32', 'url.dll,FileProtocolHandler'],
        darwin: ['open'],
      }[process.platform] ?? ['xdg-open'];
      spawn(command, [...args, loginUrl], { stdio: 'ignore' }).on('error', () => {});
    });
  });
}

async function ask(question, hidden = false) {
  process.stdout.write(question);
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) process.stdout.write(chunk, encoding);
      done();
    },
  });
  const prompt = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  const answer = await prompt.question('');
  prompt.close();
  if (hidden) process.stdout.write('\n');
  return answer.trim();
}

function stop(message) {
  console.error(message);
  process.exit(1);
}
