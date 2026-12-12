import Popper from "@mui/material/Popper";

// Autocomplete sets the popper's width to the field's. Keep its other styles, and let the list grow
// past the field to fit long options, such as a name followed by a GUID, rather than wrapping them.
export default function AutocompleteWidePopper({ style, ...props }) {
  return (
    <Popper
      {...props}
      style={{ ...style, width: "max-content", minWidth: style?.width }}
      placement="bottom-start"
    />
  );
}
