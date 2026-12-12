// سُعرة reminder sender. Cloudflare runs `scheduled` every 5 minutes (see wrangler.toml).
// Calling the endpoint more often than needed is harmless: each reminder is sent at most once.
const ENDPOINT = 'https://calorie-2cj.pages.dev/api/push/cron';

async function sendDue() {
  const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'user-agent': 'su3rah-reminders' } });
  const text = await res.text();
  if (!res.ok) throw new Error('push cron ' + res.status + ': ' + text.slice(0, 200));
  return text;
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendDue().then((t) => console.log('[su3rah] ' + t), (e) => console.error('[su3rah] ' + e.message)));
  },
  async fetch() {
    return new Response('سُعرة reminder sender: runs every 5 minutes.', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
};
