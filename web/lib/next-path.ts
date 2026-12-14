// Where to go after signing in: a path on this site, or "/".
// Browsers read "\" as "/" and drop tabs and newlines, so either can turn a path into "//other-site".
// Next cuts a redirect at ";", which would leave a different path from the one checked here.
export function safeNextPath(next: string): string {
  if (!next.startsWith("/") || next.startsWith("//") || /[\\;\x00-\x1f]/.test(next)) return "/";
  // Resolving also catches "//" hidden behind dot segments, as in "/.//other-site".
  return new URL(next, "http://site.invalid").pathname.startsWith("//") ? "/" : next;
}
