import { useState } from "react";

import {
  Autocomplete,
  TextField
} from "@mui/material";

// Only a slash and up to two digits can be typed, the start of a mask such as /26
const TYPED_MASK = /^\/?\d{0,2}$/;

const maskDigits = (text) => text.replace(/^\//, "");

/**
 * Picks a mask, such as /26, from a list. The dialog controls both the picked mask and the field's text, and
 * should treat the field as incomplete while the text isn't the picked mask's name, so it can't be submitted
 * with a mask the field doesn't show.
 *
 * Typing narrows the list to the masks that start with the typed digits, with or without the slash, and a
 * whole mask is picked as soon as it's typed. Otherwise the first match is highlighted, and Enter, Tab or
 * leaving the field picks it. Anything other than a slash or a digit is ignored, and text that no mask starts
 * with marks the field as an error rather than opening an empty list. Leaving the field then puts back the
 * mask that was picked.
 */
export default function MaskPicker(props) {
  const { id, label, options, value, onChange, inputValue, onInputChange, sx } = props;

  const [open, setOpen] = useState(false);

  const matches = options.filter((option) => maskDigits(option.name).startsWith(maskDigits(inputValue)));
  const unmatched = inputValue !== "" && matches.length === 0;

  function onTextChange(_, text, reason) {
    if (reason === "input") {
      if (!TYPED_MASK.test(text)) return;

      const typed = options.find((option) => maskDigits(option.name) === maskDigits(text));

      if (typed && typed !== value) {
        onChange(typed);
      }
    }

    onInputChange(text);
  }

  return (
    <Autocomplete
      id={id}
      forcePopupIcon={false}
      disableClearable
      autoHighlight
      autoSelect
      size="small"
      options={options}
      filterOptions={() => matches}
      getOptionLabel={(option) => option.name}
      value={value}
      onChange={(_, newValue) => onChange(newValue)}
      inputValue={inputValue}
      onInputChange={onTextChange}
      open={open && matches.length > 0}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      sx={sx}
      renderInput={(params) => (
        <TextField
          {...params}
          error={unmatched}
          label={label}
          placeholder={label}
          variant="standard"
        />
      )}
      slotProps={{
        listbox: { style: { maxHeight: "15rem" } }
      }}
    />
  );
}
