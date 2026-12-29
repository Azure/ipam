import { blue, orange, purple, teal } from "@mui/material/colors";
import { alpha } from "@mui/material/styles";

/** The kinds of allocation on the map, in the order the key lists them */
export const ALLOCATION_KINDS = [
  { kind: "vnet", label: "Virtual Network" },
  { kind: "vhub", label: "Virtual Hub" },
  { kind: "external", label: "External Network" },
  { kind: "reservation", label: "Pending Reservation" }
];

export const KIND_LABELS = Object.fromEntries(ALLOCATION_KINDS.map(({ kind, label }) => [kind, label]));

const TONES = {
  vnet: { light: blue[700], dark: blue[300] },
  vhub: { light: purple[700], dark: purple[200] },
  external: { light: teal[700], dark: teal[300] },
  reservation: { light: orange[800], dark: orange[300] }
};

/**
 * Styles any element with a `data-kind` attribute as an allocation of that kind, so the map and its key can't
 * drift apart. Text keeps at least 4.5:1 contrast with the tint behind it in both modes, including the CIDR,
 * which is slightly transparent. Check that again if you change a tone or a percentage.
 */
export function allocationStyles(theme) {
  const mode = theme.palette.mode;
  const dark = mode === "dark";
  const surface = theme.palette.background.default;
  const mix = (percent, color) => `color-mix(in srgb, var(--tone) ${percent}%, ${color})`;

  return {
    "& [data-kind]": {
      backgroundColor: mix(dark ? 31 : 19, surface),
      border: `1px solid ${mix(dark ? 52 : 42, surface)}`,
      color: mix(dark ? 55 : 68, dark ? "#fff" : "#000"),
      borderRadius: theme.shape.borderRadius
    },
    ...Object.fromEntries(Object.entries(TONES).map(([kind, tones]) => (
      [`& [data-kind="${kind}"]`, { "--tone": tones[mode] }]
    ))),
    // Dashed, as nothing is there yet
    '& [data-kind="reservation"]': {
      "--tone": TONES.reservation[mode],
      borderStyle: "dashed",
      borderColor: mix(75, surface),
      color: mix(dark ? 55 : 50, dark ? "#fff" : "#000")
    }
  };
}

/** Styles the outline around a free range that's selected */
export function selectionStyles(theme) {
  return {
    border: `2px solid ${theme.palette.success.main}`,
    backgroundColor: `color-mix(in srgb, ${theme.palette.success.main} 34%, ${theme.palette.background.default})`,
    boxShadow: `0 0 0 3px ${alpha(theme.palette.success.main, 0.28)}`
  };
}
