import DraggablePaper from "@/components/DraggablePaper";

import {
  Button,
  Dialog,
  DialogTitle,
  DialogActions,
  DialogContent,
  DialogContentText,
} from "@mui/material";

const NO_ADMINS = {
  title: "Remove All Administrators",
  message: "Saving this change leaves Azure IPAM with no designated administrators. Until one is designated, every user who signs in has full administrative control, including over Spaces, Blocks, Reservations and administrator assignments."
};

const NOT_INCLUDED = {
  title: "Remove Your Administrative Access",
  message: "Your account isn't included in this list of administrators. Saving this change revokes your administrative access, and only another administrator can restore it."
};

export default function ConfirmSave(props) {
  const { open, handleClose, handleConfirm, noAdmins, sending } = props;

  const { title, message } = noAdmins ? NO_ADMINS : NOT_INCLUDED;

  return (
    <Dialog
      open={open}
      onClose={sending ? undefined : handleClose}
      PaperComponent={DraggablePaper}
      maxWidth="xs"
      fullWidth
      aria-describedby="confirm-save-message"
    >
      <DialogTitle style={{ cursor: 'move' }}>
        {title}
      </DialogTitle>
      <DialogContent>
        <DialogContentText id="confirm-save-message">
          {message}
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button autoFocus onClick={handleClose} disabled={sending}>Cancel</Button>
        {/* Disabled while the dialog fades out, when a refused save may already have changed the list */}
        <Button
          onClick={handleConfirm}
          color="error"
          disabled={!open}
          loading={sending}
        >
          Confirm
        </Button>
      </DialogActions>
    </Dialog>
  );
}
