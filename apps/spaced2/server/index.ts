export interface Env {
  ASSETS: Fetcher;
}

export default {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return new Response(null, { status: 404 });
    }
    return env.ASSETS.fetch(request);
  },
};
