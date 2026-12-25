/** Only scalar values from JSON or YAML can serve as labels and identifiers. */
export function scalarText(value: unknown): string {
  switch (typeof value) {
    case "string":
      return value;
    case "number":
    case "boolean":
    case "bigint":
      return String(value);
    default:
      return "";
  }
}

/** Keep nested JSON visible when displaying tabular data. */
export function cellText(value: unknown): string {
  return value !== null && typeof value === "object" ? JSON.stringify(value) : scalarText(value);
}
