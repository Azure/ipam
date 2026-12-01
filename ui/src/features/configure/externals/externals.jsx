import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useSelector, useDispatch } from "react-redux";
import { useLocation } from "react-router";
import { styled } from "@mui/material/styles";

import { isEqual, sortBy, pick } from "lodash-es";

import { useSnackbar } from "notistack";

import {
  Box,
  IconButton,
  TextField,
  Autocomplete,
  Tooltip,
  CircularProgress
} from "@mui/material";

import {
  Refresh
} from "@mui/icons-material";

import { ExternalContext } from "./externalContext";

import {
  selectSpaces,
  selectBlocks,
  fetchSpacesAsync
} from "@/features/ipam/ipamSlice";

import Networks from "./networks/networks";
import Subnets from "./subnets/subnets";

const Wrapper = styled("div")(({ theme }) => ({
  height: "100%",
  width: "100%",
  display: "flex",
  flexDirection: "column",
  justifyContent: "flex-start"
}));

const MainBody = styled("div")(({ theme }) => ({
  height: "100%",
  width: "100%",
  display: "flex",
  flexDirection: "column",
  padding: theme.spacing(3)
}));

const TopSection = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  height: "50%",
  width: "100%",
  marginBottom: theme.spacing(1.5)
}));

const BottomSection = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  height: "50%",
  width: "100%",
  marginTop: theme.spacing(1.5)
}));

export default function Externals() {
  const { enqueueSnackbar } = useSnackbar();

  const location = useLocation();

  const [spaceInput, setSpaceInput] = useState('');
  const [blockInput, setBlockInput] = useState('');

  const [externals, setExternals] = useState(null);
  const [subnets, setSubnets] = useState(null);

  const [selectedSpace, setSelectedSpace] = useState(location.state?.space || null);
  const [selectedBlock, setSelectedBlock] = useState(location.state?.block || null);
  const [selectedExternal, setSelectedExternal] = useState(null);
  const [selectedSubnet, setSelectedSubnet] = useState(null);

  const [refreshing, setRefreshing] = useState(false);

  const spaces = useSelector(selectSpaces);
  const blocks = useSelector(selectBlocks);

  // const externalLoadedRef = useRef(false);

  const dispatch = useDispatch();

  var externalRef = useRef(null);

  const refresh = useCallback(() => {
    (async() => {
      try {
        setRefreshing(true);
        await dispatch(fetchSpacesAsync());
      } catch (e) {
        console.log("ERROR");
        console.log("------------------");
        console.log(e);
        console.log("------------------");
        enqueueSnackbar(e.message, { variant: "error" });
      } finally {
        setRefreshing(false);
      }
    })();
  }, [dispatch, enqueueSnackbar]);

  useEffect(() => {
    if (spaces) {
      if (selectedSpace) {
        const spaceIndex = spaces.findIndex((x) => x.name === selectedSpace.name);

        if (spaceIndex > -1) {
          if (!isEqual(spaces[spaceIndex], selectedSpace)) {
            setSelectedSpace(spaces[spaceIndex]);
          }
        } else {
          setSelectedSpace(null);
          setSelectedBlock(null);
        }
      } else {
        setSelectedBlock(null);
      }
    } else {
      setSelectedSpace(null);
    }
  }, [spaces, selectedSpace]);

  useEffect(() => {
    if (blocks) {
      if (selectedBlock) {
        const blockIndex = blocks.findIndex((x) => x.id === selectedBlock.id);

        if (blockIndex > -1) {
          if (!isEqual(blocks[blockIndex], selectedBlock)) {
            setSelectedBlock(blocks[blockIndex]);
            setExternals(blocks[blockIndex].externals);
          }
        } else {
          setSelectedBlock(null);
          setExternals([]);
        }
      } else {
        setExternals([]);
      }
    } else {
      setSelectedBlock(null);
      setExternals([]);
    }
  }, [blocks, selectedBlock]);

  useEffect(() => {
    if (selectedSpace && selectedBlock) {
      if (selectedBlock.parent_space !== selectedSpace.name) {
        setSelectedBlock(null);
      }
    }
  }, [selectedSpace, selectedBlock]);

  useEffect(() => {
    if (externals) {
      if (selectedExternal) {
        const externalIndex = externals.findIndex((x) => x.name === selectedExternal.name);

        if (externalIndex > -1) {
          if (!isEqual(externals[externalIndex], selectedExternal)) {
            setSelectedExternal(externals[externalIndex]);
          }
        } else {
          setSelectedExternal(null);
        }
      }
    } else {
      setSelectedExternal(null);
      setSubnets([]);
    }
  }, [externals, selectedExternal]);

  useEffect(() => {
    if (subnets) {
      if (selectedSubnet) {
        const subnetIndex = subnets.findIndex((x) => x.name === selectedSubnet.name);

        if (subnetIndex > -1) {
          if (!isEqual(subnets[subnetIndex], selectedSubnet)) {
            setSelectedSubnet(subnets[subnetIndex]);
          }
        } else {
          setSelectedSubnet(null);
        }
      }
    } else {
      setSelectedSubnet(null);
    }
  }, [subnets, selectedSubnet]);

  return (
    <ExternalContext value={{ externalRef, refreshing, refresh }}>
      <Wrapper ref={externalRef}>
        <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px', pt: 2, pb: 2, pr: 3, pl: 3, alignItems: 'center', borderBottom: 'solid 1px rgba(0, 0, 0, 0.12)' }}>
            <Box sx={{ display: 'flex', flexDirection: 'row', gap: '8px' }}>
              <Autocomplete
                forcePopupIcon={false}
                id="grouped-demo"
                size="small"
                options={spaces ? sortBy(spaces, 'name') : []}
                getOptionLabel={(option) => option.name}
                inputValue={spaceInput}
                onInputChange={(event, newInputValue) => setSpaceInput(newInputValue)}
                value={selectedSpace}
                onChange={(event, newValue) => setSelectedSpace(newValue)}
                isOptionEqualToValue={
                  (option, value) => {
                    const newOption = pick(option, ['name']);
                    const newValue = pick(value, ['name']);

                    return isEqual(newOption, newValue);
                  }
                }
                noOptionsText={ !spaces ? "Loading..." : "No Spaces" }
                sx={{ width: 300 }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Space"
                    placeholder="Please Select Space..."
                    slotProps={{
                      ...params.slotProps,

                      input: {
                        ...params.slotProps.input,
                        endAdornment: (
                          <Fragment>
                            {!spaces ? <CircularProgress color="inherit" size={20} /> : null}
                            {params.slotProps.input.endAdornment}
                          </Fragment>
                        ),
                      }
                    }}
                  />
                )}
                renderOption={(props, option) => {
                  // MUI passes a key built from the option's label, which would override our own once spread
                  const { key, ...optionProps } = props;

                  return (
                    <li key={option.name} {...optionProps}>
                      {option.name}
                    </li>
                  );
                }}
                slotProps={{
                  paper: {
                    sx: {
                      width: 'fit-content'
                    }
                  }
                }}
              />
              <Autocomplete
                disabled={selectedSpace === null}
                forcePopupIcon={false}
                id="grouped-demo"
                size="small"
                options={(blocks && selectedSpace) ? sortBy(blocks.filter((block) => block.parent_space === selectedSpace.name), 'name') : []}
                getOptionLabel={(option) => option.name}
                inputValue={blockInput}
                onInputChange={(event, newInputValue) => setBlockInput(newInputValue)}
                value={(selectedBlock?.parent_space === selectedSpace?.name) ? selectedBlock : null}
                onChange={(event, newValue) => setSelectedBlock(newValue)}
                isOptionEqualToValue={
                  (option, value) => {
                    const newOption = pick(option, ['id', 'name']);
                    const newValue = pick(value, ['id', 'name']);

                    return isEqual(newOption, newValue);
                  }
                }
                sx={{ width: 300 }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Block"
                    placeholder="Please Select Block..."
                    slotProps={{
                      ...params.slotProps,

                      input: {
                        ...params.slotProps.input
                      }
                    }}
                  />
                )}
                renderOption={(props, option) => {
                  // MUI passes a key built from the option's label, which would override our own once spread
                  const { key, ...optionProps } = props;

                  return (
                    <li key={option.id} {...optionProps}>
                      {option.name}
                    </li>
                  );
                }}
                slotProps={{
                  paper: {
                    sx: {
                      width: 'fit-content'
                    }
                  }
                }}
              />
              <TextField
                disabled
                id="block-cidr-read-only"
                label="Network"
                size="small"
                value={ selectedBlock ? selectedBlock.cidr : "" }
                sx={{
                  width: '11ch'
                }}
              />
            </Box>
            <Box sx={{ display: 'flex', ml: 'auto' }}>
              <Tooltip title="Refresh" placement="top" >
                <span>
                  <IconButton
                    color="primary"
                    size="small"
                    onClick={refresh}
                    disabled={ refreshing || !selectedSpace || !selectedBlock }
                  >
                    <Refresh />
                  </IconButton>
                </span>
              </Tooltip>
            </Box>
          </Box>
        <MainBody>
          <TopSection>
            <Networks
              selectedSpace={selectedSpace}
              selectedBlock={selectedBlock}
              selectedExternal={selectedExternal}
              externals={externals}
              setExternals={setExternals}
              setSelectedExternal={setSelectedExternal}
            />
          </TopSection>
          <BottomSection>
            <Subnets
              selectedSpace={selectedSpace}
              selectedBlock={selectedBlock}
              selectedExternal={selectedExternal}
              selectedSubnet={selectedSubnet}
              subnets={subnets}
              setSubnets={setSubnets}
              setSelectedSubnet={setSelectedSubnet}
            />
          </BottomSection>
        </MainBody>
      </Wrapper>
    </ExternalContext>
  );
}
