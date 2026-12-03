import { useId } from "react";

import {
  Box,
  FormControlLabel,
  Switch,
  Typography
} from "@mui/material";

import { alpha } from "@mui/material/styles";

// The lightest grays that still meet WCAG AA (4.5:1) for text this size: #757575 on the white dialog, and
// white at 56% on the dark dialog, which MUI lightens to about #393939 at a dialog's elevation
const DETAIL_COLOR = (theme) => theme.palette.mode === "dark"
  ? alpha(theme.palette.common.white, 0.56)
  : alpha(theme.palette.common.black, 0.54);

// The Pool setting in the Add and Edit External Subnet dialogs. The line under the name says what the
// current setting means, so it reads as the subnet's state rather than as instructions.
export default function PoolSetting(props) {
  const { checked, onChange, sx } = props;

  const nameId = useId();
  const detailId = useId();

  return (
    <FormControlLabel
      labelPlacement="start"
      disableTypography
      label={
        <Box sx={{ flex: 1 }}>
          <Typography id={nameId} variant="body2" sx={{ fontWeight: 500 }}>
            Pool
          </Typography>
          <Typography
            id={detailId}
            variant="caption"
            sx={{ display: "block", lineHeight: 1.4, letterSpacing: 0, color: DETAIL_COLOR }}
          >
            {checked ? "Every address can be assigned" : "Network and broadcast addresses reserved"}
          </Typography>
        </Box>
      }
      control={
        <Switch
          size="small"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          slotProps={{
            // Named by "Pool" alone, with the line as its description, rather than by the whole label
            input: { "aria-labelledby": nameId, "aria-describedby": detailId }
          }}
        />
      }
      sx={{
        width: "80%",
        m: 0,
        px: 1.5,
        py: 1,
        gap: 1,
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
        ...sx
      }}
    />
  );
}
