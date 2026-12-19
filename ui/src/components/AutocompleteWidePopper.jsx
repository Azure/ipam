import Popper from "@mui/material/Popper";

// The widest the list can be: the page, less a margin, so it always fits on screen.
const MAX_WIDTH = "calc(100% - 16px)";

// Autocomplete sets the popper's width to the field's. Keep its other styles, and let the list grow past the
// field to fit long options, such as a name followed by a GUID, until it reaches the width available. Options
// longer than that wrap, breaking text with no spaces, such as a user principal name, where it has to.
export default function AutocompleteWidePopper({ style, ...props }) {
  const fieldWidth = typeof style?.width === "number" ? `${style.width}px` : style?.width;

  return (
    <Popper
      {...props}
      style={{
        ...style,
        width: "max-content",
        minWidth: fieldWidth ? `min(${fieldWidth}, ${MAX_WIDTH})` : undefined,
        maxWidth: MAX_WIDTH,
        overflowWrap: "anywhere",
      }}
      placement="bottom-start"
    />
  );
}
