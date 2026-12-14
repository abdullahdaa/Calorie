// /su3rah-worker/* holds developer files. They stay in the repository but are not served.
export const onRequest = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
