// Keep test stacks isolated without widening the set of permitted hosts.
function localOrigin(port: string) {
  if (port === "80" || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw new Error("Expected a local port number");
  return new URL("http://localhost:" + port).origin;
}
export const web = localOrigin(process.env.SHARED_APP_PORT ?? "49172");
export const api = localOrigin(process.env.SHARED_API_PORT ?? "49176");
if (web === api) throw new Error("Use separate ports for Arctic and its API");
