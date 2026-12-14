// سُعرة على عنوان workers.dev.
// Some networks can't reach *.pages.dev addresses, while *.workers.dev works for them.
// This Worker serves the same app from a workers.dev address by passing every request
// to the existing Pages project. Nothing is moved: the app, the API, D1, sign-in and
// push reminders all keep running on calorie-2cj.pages.dev, which keeps working as before.
const ORIGIN = 'https://calorie-2cj.pages.dev';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    headers.delete('host');
    headers.set('x-su3rah-via', url.host);
    const hasBody = !['GET', 'HEAD'].includes(request.method);
    let res;
    try {
      res = await fetch(ORIGIN + url.pathname + url.search, {
        method: request.method,
        headers,
        body: hasBody ? request.body : undefined,
        redirect: 'manual',
      });
    } catch (e) {
      return new Response('تعذّر الوصول إلى سُعرة الآن. حاول بعد قليل.', { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    const out = new Headers(res.headers);
    const loc = out.get('location');
    if (loc && loc.startsWith(ORIGIN)) out.set('location', url.origin + loc.slice(ORIGIN.length));
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
  },
};
