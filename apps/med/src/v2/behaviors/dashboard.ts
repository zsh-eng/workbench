// What a dashboard draws. Its maker supplies the data; the panel only lays it out.

export type DashboardPanelData =
  | {
      readonly kind: "stat";
      readonly value: string;
      readonly delta?: string;
      readonly tone?: "neutral" | "good" | "warn";
    }
  | {
      readonly kind: "series";
      readonly points: readonly { readonly x: string; readonly y: number }[];
      readonly unit?: string;
    }
  | {
      readonly kind: "table";
      readonly columns: readonly string[];
      readonly rows: readonly (readonly string[])[];
    };

export interface DashboardPanelSpec {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly width?: "half" | "full";
  readonly data: DashboardPanelData;
}

export interface DashboardSpec {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly updatedAt: string;
  readonly panels: readonly DashboardPanelSpec[];
}
