import { createContext, Fragment, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from 'react-redux';
import { styled } from '@mui/material/styles';

import { useSnackbar } from 'notistack';

import { isEqual, throttle } from 'lodash-es';

import { DataGrid } from "@/components/grids";
import AutocompleteWidePopper from "@/components/AutocompleteWidePopper";

import {
  Box,
  Tooltip,
  IconButton,
  Autocomplete,
  TextField,
  CircularProgress,
  Typography,
  Button
}  from "@mui/material";

import {
  Person,
  Apps,
  QuestionMark,
  PersonSearch,
  SaveAlt,
  HighlightOff
} from "@mui/icons-material";

import Shrug from "@/img/pam/Shrug";

import { visuallyHidden } from "@mui/utils";

import {
  getAdmins,
  updateAdmins
} from "@/api/ipamAPI";

import { getMeAsync, getObjectId } from "@/app/slices/ipamSlice";
import { fetchNotificationsAsync } from "@/features/notifications/notificationsSlice";

import { applyChanges, replaceIfUnchanged } from "@/utils/listChanges";

import ConfirmSave from "./dialogs/ConfirmSave";

import {
  callMsGraphUsersFilter,
  callMsGraphPrincipalsFilter
} from "@/msal/graph";

const ADMIN_TYPES = {
  User: { title: "User", icon: Person },
  Principal: { title: "Principal", icon: Apps }
};

const UNKNOWN_ADMIN_TYPE = { title: "Unknown", icon: QuestionMark };

const AdminContext = createContext({});

// Page Styles

const Wrapper = styled("div")(({ theme }) => ({
  display: "flex",
  flexGrow: 1,
  height: "calc(100vh - 160px)"
}));

const MainBody = styled("div")({
  display: "flex",
  height: "100%",
  width: "100%",
  flexDirection: "column",
});

const FloatingHeader = styled("div")(({ theme }) => ({
  ...theme.typography.h6,
  display: "flex",
  flexDirection: "row",
  height: "7%",
  width: "100%",
  border: `1px solid ${theme.palette.border.grid}`,
  borderRadius: "4px",
  marginBottom: theme.spacing(3)
}));

const HeaderTitle = styled("div")(({ theme }) => ({
  ...theme.typography.h6,
  width: "30%",
  textAlign: "center",
  alignSelf: "center",
}));

const DataSection = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  height: "100%",
  width: "100%",
  borderRadius: "4px",
  // marginBottom: theme.spacing(1.5)
}));

// Grid Styles

const GridBody = styled("div")({
  height: "100%",
  width: "100%"
});

function RenderDelete(props) {
  const { data } = props;
  const { admins, setAdmins, selectedId } = use(AdminContext);

  const flexCenter = {
    display: "flex",
    alignItems: "center",
    justifyContent: "center"
  }

  // The tooltip wraps the button directly, as MUI's Tooltip names the element inside it for screen readers.
  return (
    <span style={{...flexCenter}}>
      <Tooltip title="Delete">
        <IconButton
          color="error"
          sx={{
            padding: 0,
            display: (data.id === selectedId) ? "flex" : "none"
          }}
          disableFocusRipple
          disableTouchRipple
          disableRipple
          onClick={() => setAdmins(admins.filter(x => x.id !== data.id))}
        >
          <HighlightOff />
        </IconButton>
      </Tooltip>
    </span>
  );
}

// MUI hides the icon from screen readers, so they get the type as hidden text instead.
// titleAccess would add the browser's own tooltip on top of this one.
function RenderType({ value }) {
  const { title, icon: TypeIcon } = ADMIN_TYPES[value] ?? UNKNOWN_ADMIN_TYPE;

  return (
    <>
      <Tooltip title={title}>
        <TypeIcon />
      </Tooltip>
      <Box component="span" sx={visuallyHidden}>{title}</Box>
    </>
  );
}

// The header shows an icon in place of its name, so screen readers get the name as hidden text.
function TypeHeaderComponent({ displayName }) {
  return (
    <span style={{ display: "flex", height: "100%", width: "100%", alignItems: "center", justifyContent: "center" }}>
      <PersonSearch />
      <Box component="span" sx={visuallyHidden}>{displayName}</Box>
    </span>
  );
}

export default function Admins() {
  const { enqueueSnackbar } = useSnackbar();
  const dispatch = useDispatch();

  const objectId = useSelector(getObjectId);

  const [admins, setAdmins] = useState(null);
  const [loadedAdmins, setLoadedAdmins] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);

  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState(null);
  const [input, setInput] = useState("");
  const [selected, setSelected] = useState(null);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const [appSearch, setAppSearch] = useState(false);

  const adminLoadedRef = useRef(false);

  const columns = useMemo(() => [
    {
      field: "type",
      headerName: "Type",
      headerComponent: TypeHeaderComponent,
      width: 50,
      minWidth: 50,
      maxWidth: 50,
      resizable: false,
      sortable: false,
      filter: false,
      lockPosition: "left",
      lockVisible: true,
      suppressSizeToFit: true,
      suppressAutoSize: true,
      cellRenderer: RenderType,
      cellStyle: { display: "flex", alignItems: "center", justifyContent: "center" }
    },
    { field: "name", headerName: "Name", flex: 10, filter: true },
    { field: "email", headerName: "Email", flex: 20, filter: true, valueFormatter: (params) => params.value || "N/A" },
    { field: "id", headerName: "Object ID", flex: 15, filter: true }
  ], []);

  const actionsCellRenderer = useCallback((params) => {
    return <RenderDelete data={params.data} />;
  }, []);

  const usersLoading = open && !options;
  const unchanged = isEqual(admins, loadedAdmins);

  const SearchUsers = useCallback((nameFilter) => {
    (async () => {
      try {
        setOptions(null);
        const userData = appSearch ? await callMsGraphPrincipalsFilter(nameFilter) : await callMsGraphUsersFilter(nameFilter);
        setOptions(userData.value);
      } catch (e) {
        console.log("ERROR");
        console.log("------------------");
        console.log(e);
        console.log("------------------");
        enqueueSnackbar(e.message, { variant: "error" });
      }
    })();
  }, [appSearch, enqueueSnackbar]);

  const fetchUsers = useMemo(() => throttle((input) => SearchUsers(input), 500), [SearchUsers]);

  const showAdmins = useCallback((saved, edited = saved) => {
    setLoadedAdmins(saved);
    setAdmins(edited);
  }, []);

  const refreshData = useCallback(() => {
    (async () => {
      try {
        showAdmins(await getAdmins());
      } catch (e) {
        console.log("ERROR");
        console.log("------------------");
        console.log(e);
        console.log("------------------");
        enqueueSnackbar("Error fetching admins", { variant: "error" });
      }
    })();
  }, [showAdmins, enqueueSnackbar]);

  useEffect(() => {
    if(!adminLoadedRef.current) {
      adminLoadedRef.current = true;

      refreshData();
    }
  }, [refreshData]);

  useEffect(() => {
    if(open) {
      let active = true;

      if (active) {
        fetchUsers(input);
      }

      return () => {
        active = false;
      };
    }
  }, [open, input, fetchUsers]);

  useEffect(() => {
    if (!open) {
      setOptions(null);
    }
  }, [input, open]);

  useEffect(() => {
    admins && setLoading(false);
  }, [admins]);

  function onSave() {
    (async () => {
      try {
        setSending(true);
        // Tested against the list on the page, as an unseen change could end with nobody on it, making everyone an admin
        showAdmins(await updateAdmins(replaceIfUnchanged(loadedAdmins, admins)));
        enqueueSnackbar("Successfully updated admins", { variant: "success" });
        // Changing the admins can end or start setup mode, and change the caller's own role.
        dispatch(fetchNotificationsAsync());
        dispatch(getMeAsync());
      } catch (e) {
        console.log("ERROR");
        console.log("------------------");
        console.log(e);
        console.log("------------------");
        enqueueSnackbar(e.message, { variant: "error" });
        // Someone else's change may be why the save was refused, so bring in the latest to review
        await getAdmins()
          .then((latest) => showAdmins(latest, applyChanges(latest, loadedAdmins, admins, "id")))
          .catch(() => {});
      } finally {
        setSending(false);
        setConfirming(false);
      }
    })();
  }

  // Confirmed first if the user isn't on the list, as they'd lose access, or everyone would gain it if it's empty
  function handleSave() {
    admins.some((admin) => admin.id === objectId) ? onSave() : setConfirming(true);
  }

  function handleAdd(user) {
    let newAdmin = {
      type: appSearch ? "Principal" : "User",
      name: user.displayName,
      id: user.id,
      email: appSearch ? null : user.userPrincipalName,
    };

    if(!admins.find(obj => { return obj.id === user.id })) {
      setAdmins((admins) => [...admins, newAdmin]);
    } else {
      console.log("Admin already added!");
      enqueueSnackbar('Admin already added!', { variant: 'error' });
    }

    setSelected(null);
  }

  const toggleAppSearch = () => {
    setAppSearch((current) => !current);
  };

  const handleRowClicked = useCallback((event) => {
    const data = event.data;
    setSelectedId(prevId => prevId === data.id ? null : data.id);
  }, []);

  const noRowsOverlay = useMemo(() => {
    return (
      <Fragment>
        <Shrug />
        <Typography
          variant="overline"
          sx={{
            display: "block",
            mt: 1
          }}>
          Nothing yet...
        </Typography>
      </Fragment>
    );
  }, []);

  return (
    <AdminContext value={{ admins, setAdmins, selectedId }}>
      <Wrapper>
        <MainBody>
          <FloatingHeader>
            <Box sx={{ display: "flex", alignItems: "center", width: "35%", p: 0.5 }}>
              <Tooltip
                title={ appSearch ? "Service Principals" : "Users" }
                arrow
                slotProps={{
                  popper: {
                    sx: {
                        "& .MuiTooltip-tooltip": {
                          left: appSearch ? "32px" : "8px"
                        },
                        "& .MuiTooltip-arrow": {
                          left: appSearch ? "-32px !important" : "-8px !important"
                        }
                    }
                  }
                }}
              >
                {/* <IconButton onClick={toggleAppSearch} color="primary">
                  { appSearch ? <Apps /> : <Person /> }
                </IconButton> */}
                <Button
                  variant="outlined"
                  size="large"
                  startIcon={ appSearch ? <Apps /> : <Person /> }
                  onClick={toggleAppSearch}
                  sx={[
                    {
                      borderRight: "unset",
                      borderRadius: "4px 0px 0px 4px",
                      // MUI's outline color for inputs, so the button matches the search box beside it
                      borderColor: "rgba(0, 0, 0, 0.23)",
                      padding: "8px",
                      left: "1px",
                      minWidth: "unset",
                      "& .MuiButton-startIcon": { margin: "unset" }
                    },
                    (theme) => theme.applyStyles("dark", {
                      borderColor: "rgba(255, 255, 255, 0.23)"
                    })
                  ]}
                />
              </Tooltip>
              <Autocomplete
                size="small"
                disabled={!admins || sending}
                autoHighlight
                blurOnSelect={true}
                forcePopupIcon={false}
                sx={{
                  // ml: 2,
                  width: 300
                }}
                open={open}
                value={selected}
                onOpen={() => {
                  setOpen(true);
                }}
                onClose={() => {
                  setOpen(false);
                }}
                onInputChange={(event, newInput) => {
                  setInput(newInput);
                }}
                onChange={(event, newValue) => {
                  newValue ? handleAdd(newValue) : setSelected(null);
                }}
                isOptionEqualToValue={(option, value) => option.displayName === value.displayName}
                getOptionLabel={(option) => appSearch ? `${option.displayName} (${option.appId})` : `${option.displayName} (${option.userPrincipalName})`}
                options={options || []}
                loading={usersLoading}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label={ appSearch ? "Principal Search" : "User Search" }
                    slotProps={{
                      ...params.slotProps,

                      input: {
                        ...params.slotProps.input,
                        endAdornment: (
                          <Fragment>
                            {usersLoading ? <CircularProgress color="inherit" size={20} /> : null}
                            {params.slotProps.input.endAdornment}
                          </Fragment>
                        ),
                        style: {
                          borderRadius: "0px 4px 4px 0px"
                        }
                      }
                    }}
                  />
                )}
                slots={{
                  popper: AutocompleteWidePopper
                }}
              />
            </Box>
            <HeaderTitle>Admin Users</HeaderTitle>
            <Box
              sx={{
                display: "flex",
                justifyContent: "flex-end",
                alignItems: "center",
                width: "35%",
                ml: 2,
                mr: 2
              }}>
              <Tooltip title="Save" >
                <IconButton
                  color="primary"
                  aria-label="Save"
                  component="span"
                  style={{
                    visibility: unchanged ? 'hidden' : 'visible'
                  }}
                  disabled={sending}
                  onClick={handleSave}
                >
                  <SaveAlt />
                </IconButton>
              </Tooltip>
            </Box>
          </FloatingHeader>
          <DataSection>
            <GridBody>
              <DataGrid
                viewSettingKey="admins"
                rowData={admins}
                columnDefs={columns}
                isLoading={loading || sending}
                noRowsOverlay={noRowsOverlay}
                onRowClicked={handleRowClicked}
                actionsCellRenderer={actionsCellRenderer}
              />
            </GridBody>
          </DataSection>
        </MainBody>
      </Wrapper>
      <ConfirmSave
        open={confirming}
        handleClose={() => setConfirming(false)}
        handleConfirm={onSave}
        noAdmins={admins?.length === 0}
        sending={sending}
      />
    </AdminContext>
  );
}
