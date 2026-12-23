import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router';
import { useSnackbar } from 'notistack';

import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import Button from '@mui/material/Button';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Alert from '@mui/material/Alert';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';

import CloseIcon from '@mui/icons-material/Close';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';

import DraggablePaper from '@/components/DraggablePaper';
import { getSeverityColor } from './utils/severityMeta';
import SeverityIcon from './SeverityIcon';
import { executeNotificationActionAsync, removeNotification } from './notificationsSlice';
import { RESTART_REASON, DEFAULT_RESTART_REASON } from './utils/notificationConstants';
import { getAdminStatus, refreshAllAsync } from '@/app/slices/ipamSlice';
import { beginServiceRestart } from '@/features/restart/restartSlice';
import { restartBaseline } from '@/utils/serviceRestart';

// A spreadsheet runs a cell starting with one of these as a formula, so it's escaped as OWASP's CSV
// injection guidance recommends: https://owasp.org/www-community/attacks/CSV_Injection
const FORMULA_START = /^[=+\-@\t\r\n＝＋－＠]/;

// One CSV field, quoted as RFC 4180 describes
function csvCell(value) {
  const text = String(value ?? '');
  const safe = FORMULA_START.test(text) ? `'${text}` : text;

  return `"${safe.replaceAll('"', '""')}"`;
}

// The columns of the affected items CSV, and how each item type is named in it
const AFFECTED_COLUMNS = [
  ['Type', 'type'],
  ['Space', 'space'],
  ['Block', 'block'],
  ['External Network', 'externalNetwork'],
  ['External Subnet', 'externalSubnet'],
  ['Endpoint', 'endpoint'],
  ['Address', 'address'],
];

const AFFECTED_TYPES = {
  block: 'Block',
  externalNetwork: 'External Network',
  externalSubnet: 'External Subnet',
  endpoint: 'Endpoint',
  reservations: 'Reservations',
};

// Identifies an affected item by where it is, as no two items share a location
const affectedKey = (item) => AFFECTED_COLUMNS.map(([, field]) => item[field] ?? '').join('/');

// An affected item's own name, or null for the Reservations in a Block, and the path to it from its Space, as
// [field, name] pairs
function affectedPlace(item) {
  const path = ['space', 'block', 'externalNetwork', 'externalSubnet', 'endpoint']
    .filter((field) => item[field])
    .map((field) => [field, item[field]]);
  const name = item.type === 'reservations' ? null : path.pop()[1];

  return { name, path };
}

// The affected items as a table whose header stays in place while the rows scroll (MUI's "Sticky header"
// table). Its height is fixed, so the dialog is the same size however many items there are. The container is
// focusable, so the rows can be scrolled from the keyboard.
function AffectedItemsTable({ items }) {
  return (
    <TableContainer
      component={Paper}
      variant="outlined"
      role="region"
      aria-label="Affected items"
      tabIndex={0}
      sx={{ mt: 2, height: 216 }}
    >
      <Table size="small" stickyHeader aria-label="Affected items">
        <TableHead>
          <TableRow>
            <TableCell>Item</TableCell>
            <TableCell>Location</TableCell>
            <TableCell>Address</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {items.map((item) => {
            const type = AFFECTED_TYPES[item.type] ?? item.type;
            const { name, path } = affectedPlace(item);

            return (
              <TableRow key={affectedKey(item)}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {name ?? type}
                  {name && (
                    <Typography variant="caption" component="div" sx={{ color: 'text.secondary' }}>
                      {type}
                    </Typography>
                  )}
                </TableCell>
                {/* Each name stays on one line, so the path only wraps between names */}
                <TableCell>
                  {path.map(([field, part], index) => (
                    <Fragment key={field}>
                      {index > 0 && ' › '}
                      <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{part}</Box>
                    </Fragment>
                  ))}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', fontFamily: 'monospace', fontSize: 12 }}>
                  {item.address ?? '—'}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

// Draggable detail view for a single notification. Mirrors the app's existing
// dialog styling (plain title, no divider rules). Server actions report their
// outcome via toast notifications: success resolves + closes; failure keeps the
// notification so it can be addressed again later. A resolve action that can't be
// undone shows its `confirm` text as a warning from the start, and asks for
// confirmation before making the request. Only the footer changes, so the dialog
// keeps its size. The caller keys it by the notification, so each one starts with
// fresh state.
function NotificationDetailDialog({ notification, open, onClose, onDismiss }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { enqueueSnackbar } = useSnackbar();
  const isAdmin = useSelector(getAdminStatus);
  const warningId = useId();

  const [submitting, setSubmitting] = useState(false);
  // A resolve action that needs confirming, such as one that can't be undone, waiting for the user to confirm it
  const [confirming, setConfirming] = useState(null);
  // The button that asks for confirmation, which gets focus back when the user cancels
  const armRef = useRef(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (!confirming && cancelledRef.current) {
      cancelledRef.current = false;
      armRef.current?.focus();
    }
  }, [confirming]);

  if (!notification) {
    return null;
  }

  const severity = getSeverityColor(notification.severity);

  const allActions = notification.actions ?? [];
  const docLinks = allActions.filter((a) => a.kind === 'link');
  const resolveActions = allActions.filter((a) => a.kind === 'resolve');
  const navigateActions = allActions.filter((a) => a.kind === 'navigate');

  // Primary CTA(s): resolve actions if present, otherwise navigate actions.
  const primaryActions = resolveActions.length ? resolveActions : navigateActions;
  const secondaryActions = resolveActions.length ? navigateActions : [];

  // The resolve action that needs confirming, whose warning is shown throughout
  const warned = resolveActions.find((a) => a.confirm);
  const affectedItems = notification.affectedItems ?? [];

  const downloadAffectedItems = () => {
    const rows = [
      AFFECTED_COLUMNS.map(([label]) => label),
      ...affectedItems.map((item) => AFFECTED_COLUMNS.map(([, field]) => (field === 'type' ? AFFECTED_TYPES[item.type] ?? item.type : item[field]))),
    ];

    // The byte order mark tells Excel the file is UTF-8
    const csv = '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const link = document.createElement('a');

    link.href = url;
    link.download = `${notification.id}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url));
  };

  const submit = async (action) => {
    setSubmitting(true);

    try {
      const result = await dispatch(executeNotificationActionAsync({ notification, action })).unwrap();
      enqueueSnackbar(result?.message ?? action.successText ?? 'Action completed.', { variant: 'success' });
      dispatch(removeNotification(notification.id));
      onClose();

      // A remediation that restarts the service raises the full-screen gate so the
      // user gets clear feedback while the app cycles back up. The response says what
      // the gate waits for, and that a restart is still to come.
      if (action.causesRestart && result?.status === 'accepted') {
        const reason = RESTART_REASON[notification.id] ?? DEFAULT_RESTART_REASON;
        dispatch(beginServiceRestart({ reason, baseline: restartBaseline(result) }));
      } else {
        // The fix may have changed the address plan, so load it again
        dispatch(refreshAllAsync());
      }
    } catch (err) {
      enqueueSnackbar(action.errorText ?? err?.message ?? 'Action failed.', { variant: 'error' });
      setSubmitting(false);
      setConfirming(null);
    }
  };

  const handleNavigate = (action) => {
    if (action.to) {
      navigate(action.to);
      onClose();
    }
  };

  const handleFooterAction = (action) => {
    if (action.kind !== 'resolve') {
      handleNavigate(action);
    } else if (action.confirm && confirming?.id !== action.id) {
      setConfirming(action);
    } else {
      submit(action);
    }
  };

  const handleDocLink = (action) => {
    if (action.href) {
      window.open(action.href, '_blank', 'noopener,noreferrer');
    }
  };

  const handleDismiss = () => {
    onDismiss(notification);
    onClose();
  };

  let footer;

  if (confirming) {
    footer = (
      <Fragment>
        <Button
          color="inherit"
          autoFocus
          disabled={submitting}
          onClick={() => {
            cancelledRef.current = true;
            setConfirming(null);
          }}
        >
          Cancel
        </Button>
        <Button
          variant="contained"
          color="error"
          disableElevation
          loading={submitting}
          loadingPosition="start"
          aria-describedby={confirming.confirm ? warningId : undefined}
          // This button replaces the one that asked for confirmation, so a double-click's second click lands here
          onClick={(event) => event.detail <= 1 && handleFooterAction(confirming)}
        >
          {confirming.confirmLabel ?? confirming.label}
        </Button>
      </Fragment>
    );
  } else if (notification.dismissible || primaryActions.length > 0) {
    footer = (
      <Fragment>
        {notification.dismissible && (
          <Button color="inherit" disabled={submitting} onClick={handleDismiss}>
            Dismiss
          </Button>
        )}
        {secondaryActions.map((action) => (
          <Button
            key={action.id}
            variant="outlined"
            color="warning"
            disabled={submitting}
            onClick={() => handleFooterAction(action)}
          >
            {action.label}
          </Button>
        ))}
        {primaryActions.map((action) => {
          const blocked = action.requiresAdmin && !isAdmin;

          const button = (
            <Button
              key={action.id}
              ref={action === warned ? armRef : undefined}
              variant="contained"
              color="warning"
              disableElevation
              disabled={submitting || blocked}
              loading={action.kind === 'resolve' && submitting}
              loadingPosition="start"
              onClick={() => handleFooterAction(action)}
            >
              {action.label}
            </Button>
          );

          return blocked ? (
            <Tooltip key={action.id} title="Requires an administrator">
              <span>{button}</span>
            </Tooltip>
          ) : (
            button
          );
        })}
      </Fragment>
    );
  } else {
    footer = null;
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      PaperComponent={DraggablePaper}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle sx={{ cursor: 'move', pr: 6 }}>
        <Box component="span" sx={{ display: 'block', lineHeight: 1.3 }}>
          {notification.title}
        </Box>
        {notification.category && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.25 }}>
            <SeverityIcon
              severity={notification.severity}
              sx={{ color: `${severity}.main`, fontSize: 16 }}
            />
            <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 400 }}>
              {notification.category}
            </Typography>
          </Box>
        )}
        <IconButton
          aria-label="close"
          onClick={onClose}
          onPointerDown={(event) => event.stopPropagation()}
          sx={{ position: 'absolute', right: 8, top: 8, color: 'text.secondary' }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ pt: 1 }}>
        <Typography variant="body1" sx={{ lineHeight: 1.6, whiteSpace: 'pre-line' }}>
          {notification.message}
        </Typography>

        {affectedItems.length > 0 && <AffectedItemsTable items={affectedItems} />}

        {(docLinks.length > 0 || affectedItems.length > 0) && (
          // Side by side when the list can be downloaded, as other notifications' links are stacked
          <Stack
            direction={affectedItems.length > 0 ? 'row' : 'column'}
            useFlexGap
            sx={{ mt: 2, flexWrap: 'wrap', columnGap: 3, rowGap: 0.5 }}
          >
            {docLinks.map((action) => (
              <Link
                key={action.id}
                component="button"
                type="button"
                variant="body2"
                underline="hover"
                onClick={() => handleDocLink(action)}
                sx={{
                  alignSelf: 'flex-start',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.5,
                }}
              >
                {action.label}
                <OpenInNewIcon sx={{ fontSize: 16 }} />
              </Link>
            ))}
            {affectedItems.length > 0 && (
              <Link
                component="button"
                type="button"
                variant="body2"
                underline="hover"
                onClick={downloadAffectedItems}
                sx={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 0.5 }}
              >
                Download as CSV
                <FileDownloadOutlinedIcon sx={{ fontSize: 16 }} />
              </Link>
            )}
          </Stack>
        )}
      </DialogContent>

      {/* Shown throughout, outside the scrolling content, so the dialog keeps its size when the user
          confirms and the warning stays beside the button. A note rather than an alert, as it isn't news. */}
      {warned && (
        <Alert id={warningId} role="note" severity="warning" sx={{ mx: 3, mt: 0, mb: 1.5 }}>
          {warned.confirm}
        </Alert>
      )}

      {footer && <DialogActions sx={{ px: 3, pb: 2 }}>{footer}</DialogActions>}
    </Dialog>
  );
}

export default NotificationDetailDialog;
