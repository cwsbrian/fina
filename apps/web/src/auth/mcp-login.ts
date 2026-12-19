/** Better Auth signs the OAuth request before sending the user to login. */
export function isMcpAuthorizationLogin(
  query: Pick<URLSearchParams, "has" | "get">,
): boolean {
  if (query.has("sig") || query.has("ba_param")) return true;
  const from = query.get("from");
  if (!from) return false;
  try {
    const url = new URL(from, "https://fina.invalid");
    return url.origin === "https://fina.invalid" && url.pathname === "/mcp/consent";
  } catch {
    return false;
  }
}

export function signUpQueryIsMcpAuthorization(
  query: Record<string, string | string[] | undefined>,
): boolean {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (value !== undefined) params.set(key, value);
  }
  return isMcpAuthorizationLogin(params);
}
