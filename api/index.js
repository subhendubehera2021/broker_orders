import app from "../src/app.js";

const REWRITTEN_ROUTE_PARAMETER = "__vercel_route";

export default function handler(request, response) {
  const requestUrl = new URL(
    request.url ?? "/",
    `http://${request.headers.host ?? "localhost"}`,
  );
  const apiRoute = requestUrl.searchParams.get(REWRITTEN_ROUTE_PARAMETER);

  if (apiRoute !== null) {
    requestUrl.searchParams.delete(REWRITTEN_ROUTE_PARAMETER);
    const query = requestUrl.searchParams.toString();
    request.url = `/api/${apiRoute}${query ? `?${query}` : ""}`;
  }

  return app(request, response);
}
