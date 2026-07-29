// functions/_middleware.js
// Canonical host. www.cubingclubs.net is a custom domain on the same Pages
// project, so without this it serves the whole site a second time on a second
// hostname. Only the canonical tags were keeping that out of Google's index.
// Runs ahead of every asset and every other Function; everything that is not
// the www host falls straight through, so previews and localhost are untouched.

const WWW_HOST = 'www.cubingclubs.net';
const APEX_HOST = 'cubingclubs.net';

export async function onRequest(context) {
  const url = new URL(context.request.url);

  if (url.hostname === WWW_HOST) {
    url.hostname = APEX_HOST;
    return Response.redirect(url.toString(), 301);
  }

  return context.next();
}
