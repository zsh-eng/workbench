/** The shelf mark, also rasterized for Chrome's toolbar. */
export const horizon =
  "M4 16a14 14 0 1 1 28 0M1 18h34v2H1zm4 5h26v1.7H5zm6 4h14v1.4H11z";

export function ArcticMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 36 31" width="25" height="22">
      <path d={horizon} fill="currentColor" />
    </svg>
  );
}
