import { handleDav } from "~/.server/dav";

const handle = ({ request, params }: { request: Request; params: { "*"?: string } }) => {
  // The router decodes the path; the raw one keeps names with % or # intact
  const path = new URL(request.url).pathname.replace(/^\/dav/, "");
  return handleDav(request, path || params["*"] || "/");
};
export const loader = handle;
export const action = handle;
