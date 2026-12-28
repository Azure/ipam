import { useEffect, useState } from "react";
import { useDispatch } from "react-redux";
import { useLocation } from "react-router";

import { useSnackbar } from "notistack";

import DraggablePaper from "@/components/DraggablePaper";
import MaskPicker from "@/components/MaskPicker";

import {
  Box,
  Button,
  Divider,
  Tooltip,
  TextField,
  Dialog,
  DialogTitle,
  DialogActions,
  DialogContent,
  FormGroup,
  FormControlLabel,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";

import {
  createBlockResvAsync
} from "@/app/slices/ipamSlice";

import { RESERVATION_DESC_REGEX } from "@/utils/validation";

import {
  CIDR_REGEX,
  cidrMasks,
  getCidrMask
} from "@/utils/ip";

export default function AddReservation(props) {
  const { open, handleClose, selectedSpace, selectedBlock } = props;

  const { enqueueSnackbar } = useSnackbar();

  const location = useLocation();

  const [description, setDescription] = useState({ value: "", error: false });
  const [mask, setMask] = useState(null);
  const [cidr, setCidr] = useState(location.state?.cidr ? { value: location.state.cidr, error: false } : { value: "", error: true });
  const [sending, setSending] = useState(false);

  const [maskOptions, setMaskOptions] = useState(null);
  const [maskInput, setMaskInput] = useState('');

  const [reverseSearch, setReverseSearch] = useState(false);
  const [smallestCIDR, setSmallestCIDR] = useState(false);

  const [invalidForm, setInvalidForm] = useState(false);

  const [mode, setMode] = useState(location.state?.cidr ? "manual" : "auto");

  const checked = mode === "auto";

  const dispatch = useDispatch();

  function onModeChange(_, newMode) {
    if (newMode !== null) {
      setMode(newMode);
    }
  }

  function onCancel() {
    handleClose();

    setMode("auto");
    setDescription({ value: "", error: false });
    setMask(maskOptions?.[0] ?? null);
    setReverseSearch(false);
    setSmallestCIDR(false);
    setCidr({ value: "", error: true });
  }

  function onSubmit() {
    var body = {
      ...(description.value.length > 0 && { desc: description.value }),
      ...(checked && { size: mask.value }),
      ...(checked && { reverseSearch: reverseSearch }),
      ...(checked && { smallestCidr: smallestCIDR }),
      ...(!checked && { cidr: cidr.value })
    };

    (async () => {
      try {
        setSending(true);
        await dispatch(createBlockResvAsync({ space: selectedSpace.name, block: selectedBlock.name, body: body })).unwrap();
        enqueueSnackbar("Successfully created new Reservation", { variant: "success" });
        onCancel();
      } catch (e) {
        console.log("ERROR");
        console.log("------------------");
        console.log(e);
        console.log("------------------");
        enqueueSnackbar(e.message, { variant: "error" });
      } finally {
        setSending(false);
      }
    })();
  }

  function onDescriptionChange(event) {
    setDescription({
      value: event.target.value,
      error: validateDescription(event.target.value),
    });
  }

  function validateDescription(description) {
    const regex = new RegExp(
      RESERVATION_DESC_REGEX
    );

    return description ? !regex.test(description) : false;
  }

  function onCidrChange(event) {
    setCidr({
      value: event.target.value,
      error: validateCidr(event.target.value),
    });
  }

  function validateCidr(cidr) {
    const regex = new RegExp(
      CIDR_REGEX
    );

    return cidr ? !regex.test(cidr) : true;
  }

  useEffect(() => {
    const descError = description.error;
    const maskError = checked ? (!mask || maskInput !== mask.name) : false;
    const cidrError = !checked ? cidr.error : false;

    setInvalidForm(descError || maskError || cidrError);
  }, [checked, description, mask, maskInput, cidr]);

  useEffect(() => {
    if (selectedBlock) {
      let currentMask = getCidrMask(selectedBlock.cidr);
      let availableMasks = cidrMasks.filter((opt) => opt.value >= currentMask && opt.value <= 29);

      setMaskOptions(availableMasks);
      setMask(availableMasks[0]);
    } else {
      setMask(null);
      setMaskOptions(null);
    }
  }, [selectedBlock]);

  return (
    <Dialog
      open={open}
      // Escape and a click outside the dialog get here even while Cancel is disabled
      onClose={sending ? undefined : onCancel}
      PaperComponent={DraggablePaper}
      maxWidth="xs"
      fullWidth
    >
      <DialogTitle style={{ cursor: 'move' }}>
        Create Reservation
      </DialogTitle>
      <DialogContent>
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center"
          }}>
          <Tooltip
            arrow
            disableFocusListener
            placement="right"
            title={
              <>
                - Optional
                <br />- Max of 128 characters
                <br />- Can contain alphanumerics
                <br />- Can contain spaces
                <br />- Can contain underscore, hyphen, slash and period
                <br />- Cannot start/end with underscore, hyphen, slash or period
              </>
            }
          >
            <TextField
              error={description.error}
              margin="dense"
              label="Description"
              variant="standard"
              value={description.value}
              onChange={(event) => onDescriptionChange(event)}
              sx={{ width: "80%" }}
              slotProps={{
                htmlInput: { spellCheck: false }
              }}
            />
          </Tooltip>
          <Box sx={{ width: "80%", mt: 2, mb: 0.5, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <Typography
              variant="caption"
              sx={{
                color: "text.secondary",
                display: 'block',
                mb: 0.75,
                width: '100%',
                textAlign: 'center'
              }}>
              Allocation Mode
            </Typography>
            <ToggleButtonGroup
              color="primary"
              value={mode}
              exclusive
              onChange={onModeChange}
              size="small"
            >
              <ToggleButton value="auto" sx={{ px: 4 }}>Auto</ToggleButton>
              <ToggleButton value="manual" sx={{ px: 4 }}>Manual</ToggleButton>
            </ToggleButtonGroup>
          </Box>
          <Divider sx={{ width: "80%", my: 1.5 }} />
          <Box sx={{ width: "80%", minHeight: 80 }}>
          {mode === "auto" ? (
            <Box sx={{ display: "flex", flexDirection: "row", alignItems: "flex-end", justifyContent: "center", gap: 3 }}>
              <MaskPicker
                id="cidr-mask-max"
                label="Mask"
                options={maskOptions || []}
                value={mask}
                onChange={setMask}
                inputValue={maskInput}
                onInputChange={setMaskInput}
                sx={{ width: '7ch', flexShrink: 0 }}
              />
              <FormGroup>
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={reverseSearch}
                      onChange={() => setReverseSearch(prev => !prev)}
                    />
                  }
                  label={<Typography variant="body2">Reverse Search</Typography>}
                  sx={{ mb: 0.5 }}
                />
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={smallestCIDR}
                      onChange={() => setSmallestCIDR(prev => !prev)}
                    />
                  }
                  label={<Typography variant="body2">Smallest CIDR</Typography>}
                />
              </FormGroup>
            </Box>
          ) : (
            // As tall as the Auto row, which its two switches set, so CIDR sits where Mask does
            <Box sx={{ display: "flex", alignItems: "flex-end", justifyContent: "center", minHeight: 52 }}>
              <Tooltip
                arrow
                disableFocusListener
                placement="right"
                title={
                  <>
                    - Must be in valid CIDR notation format
                    <br />- Example: 10.1.5.0/24
                  </>
                }
              >
                <TextField
                  autoFocus
                  error={cidr.value ? cidr.error : false}
                  size="small"
                  label="CIDR"
                  placeholder="x.x.x.x/x"
                  variant="standard"
                  value={cidr.value}
                  onChange={(event) => onCidrChange(event)}
                  sx={{ width: "20ch" }}
                  slotProps={{
                    htmlInput: { spellCheck: false }
                  }}
                />
              </Tooltip>
            </Box>
          )}
          </Box>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button
          disabled={sending}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          onClick={onSubmit}
          loading={sending}
          disabled={invalidForm || !selectedSpace || !selectedBlock}
        >
          Create
        </Button>
      </DialogActions>
    </Dialog>
  );
}
