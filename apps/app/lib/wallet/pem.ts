/** A PEM from a variable: as is, with "\\n" for newlines, or base64 of the file. */
export function readPem(value: string): string {
  const text = value.includes("-----BEGIN")
    ? value
    : Buffer.from(value, "base64").toString("utf8");
  return text.replaceAll("\\n", "\n");
}
