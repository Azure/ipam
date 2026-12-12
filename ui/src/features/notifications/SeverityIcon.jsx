import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import ErrorIcon from '@mui/icons-material/Error';

import { getSeverityColor } from './utils/severityMeta';

// Maps an MUI palette color (error | warning | info) to its icon.
const SEVERITY_ICON = {
  info: InfoOutlinedIcon,
  warning: WarningAmberIcon,
  error: ErrorIcon,
};

// Renders the icon for a notification severity, forwarding any MUI SvgIcon props.
function SeverityIcon({ severity, ...props }) {
  const Icon = SEVERITY_ICON[getSeverityColor(severity)] ?? InfoOutlinedIcon;

  return <Icon {...props} />;
}

export default SeverityIcon;
