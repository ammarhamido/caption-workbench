export const TOOL_LABELS = {
  convert: "Convert",
  shift: "Shift timing",
  clean: "Clean",
  merge: "Merge",
  encoding: "UTF-8",
  preset: "UTF-8 + Merge",
} as const;

export const STATUS_LABELS = {
  done: "Done",
  partial: "Partial",
  failed: "Failed",
} as const;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

/** The same on the server and in the browser. */
export function formatDate(iso: string): string {
  return `${dateFormat.format(new Date(iso))} UTC`;
}
