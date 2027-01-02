import { paths } from "./material/paths";

export type MaterialName = keyof typeof paths;

export function Material({ name, size = 24 }: { name: MaterialName; size?: number }) {
  return (
    <svg
      viewBox="0 -960 960 960"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      style={{ display: "block", flexShrink: 0 }}
    >
      <path d={paths[name]} />
    </svg>
  );
}
