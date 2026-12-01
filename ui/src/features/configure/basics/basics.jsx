import { useCallback, useEffect, useRef, useState } from "react";
import { useSelector, useDispatch } from "react-redux";
import { styled } from "@mui/material/styles";

import { useSnackbar } from "notistack";

import SpaceDataGrid from "./space/space";
import BlockDataGrid from "./block/block";

import { BasicContext } from "./basicContext";

import {
  selectSpaces,
  selectBlocks,
  fetchSpacesAsync
} from "@/features/ipam/ipamSlice";

const Wrapper = styled("div")(({ theme }) => ({
  height: "calc(100vh - 110px)",
  display: "flex",
  flexDirection: "column",
  justifyContent: "flex-start",
  padding: theme.spacing(3),
}));

const MainBody = styled("div")({
  height: "100%",
  width: "100%",
  display: "flex",
  flexDirection: "column",
});

const TopSection = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  height: "50%",
  width: "100%",
  border: `1px solid ${theme.palette.border.grid}`,
  // borderRadius: "4px",
  marginBottom: theme.spacing(1.5)
}));

const BottomSection = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  height: "50%",
  width: "100%",
  border: `1px solid ${theme.palette.border.grid}`,
  // borderRadius: "4px",
  marginTop: theme.spacing(1.5)
}));

export default function Basics() {
  const { enqueueSnackbar } = useSnackbar();

  const [refreshing, setRefreshing] = useState(false);
  const [selectedSpace, setSelectedSpace] = useState(null);
  const [selectedBlock, setSelectedBlock] = useState(null);

  const configLoadedRef = useRef(false);

  const spaces = useSelector(selectSpaces);
  const blocks = useSelector(selectBlocks);

  const dispatch = useDispatch();

  var configureRef = useRef(null);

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
    if(!configLoadedRef.current) {
      refresh();
      configLoadedRef.current = true;
    }
  }, [refresh]);

  // useEffect(() => {
  //   if(blocks && selectedBlock) {
  //     let targetBlock = blocks.find(x => x.name === selectedBlock.name);

  //     if(targetBlock) {
  //       if(!isEqual(targetBlock, selectedBlock)) {
  //         setSelectedBlock(targetBlock)
  //       }
  //     }
  //   }
  // }, [blocks, selectedBlock]);

  return (
    <BasicContext value={{ configureRef, spaces, blocks, refreshing, refresh }}>
      <Wrapper ref={configureRef}>
        <MainBody>
          <TopSection>
            <SpaceDataGrid
              selectedSpace={selectedSpace}
              setSelectedSpace={setSelectedSpace}
              setSelectedBlock={setSelectedBlock}
            />
          </TopSection>
          <BottomSection>
            <BlockDataGrid
              selectedSpace={selectedSpace}
              selectedBlock={selectedBlock}
              setSelectedBlock={setSelectedBlock}
            />
          </BottomSection>
        </MainBody>
      </Wrapper>
    </BasicContext>
  );
}
