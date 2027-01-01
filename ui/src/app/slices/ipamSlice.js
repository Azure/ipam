import { createAsyncThunk, createSelector, createSlice } from '@reduxjs/toolkit';

import { concat, merge, cloneDeep, isEqual, uniq } from 'lodash-es';

import {
  fetchSpaces,
  createSpace,
  updateSpace,
  deleteSpace,
  createBlock,
  updateBlock,
  deleteBlock,
  updateBlockNetworks,
  createBlockExternal,
  updateBlockExternal,
  deleteBlockExternal,
  createBlockExtSubnet,
  updateBlockExtSubnet,
  deleteBlockExtSubnet,
  replaceBlockExtSubnetEndpoints,
  createBlockResv,
  deleteBlockResvs,
  fetchVNets,
  fetchVHubs,
  fetchSubnets,
  fetchEndpoints,
  fetchNetworks,
  refreshAll,
  getMe,
  updateMe
} from '@/api/ipamAPI';

const subnetMap = {
  AFW: "Azure Firewall",
  VGW: "Virtual Network Gateway",
  BAS: "Azure Bastion",
  AGW: "Application Gateway"
};

const initialState = {
  userId: null,
  objectId: null,
  refreshInterval: null,
  viewSettings: null,
  isAdmin: false,
  roles: [],
  spaces: null,
  subscriptions: null,
  vNets: null,
  vHubs: null,
  subnets: null,
  endpoints: null,
  darkMode: false,
  // An unsaved 'light' or 'dark' selection from Profile, kept apart from darkMode so /me polling can't overwrite it.
  themePreview: null,
  meLoaded: false,
  refreshing: false,
};

// A private endpoint row carries its connected service's ID, and address spaces can overlap across
// networks, so the ID and IP alone don't identify a row. The subnet makes the key unique.
// Rows without a private IP, such as Bastions and public load balancer frontends, are told apart by their
// public IP resource rather than their position, which changes whenever an endpoint before them is added
// or removed.
function withEndpointKeys(endpoints) {
  const counts = {};

  return endpoints.map((endpoint) => {
    const publicIpId = endpoint.metadata?.publicIpId?.toLowerCase();
    const base = `${endpoint.id}@${endpoint.subnetId}@`;
    const key = endpoint.privateIp ? `${base}${endpoint.privateIp}` : publicIpId ? `${base}public:${publicIpId}` : base;

    counts[key] = (counts[key] ?? 0) + 1;

    // Rows with neither address are numbered, as are repeats of any key, since rows that are otherwise
    // identical can't be told apart. Neither an IP address nor a resource ID can contain '#'.
    endpoint.uniqueId = key !== base && counts[key] === 1 ? key : `${key}#${counts[key] - 1}`;

    return endpoint;
  });
}

// The functions below are called thunks and allow us to perform async logic. It
// can be dispatched like a regular action: `dispatch(incrementAsync(10))`. This
// will call the thunk with the `dispatch` function as the first argument. Async
// code can then be executed and other actions can be dispatched. Thunks are
// typically used to make async requests.

// function parseError(error) {
//   console.log("ERROR DETAILS");
//   console.log("------------------");
//   console.log(error);
//   console.log("------------------");

//   if (error.response) {
//     // The request was made and the server responded with a status code
//     // that falls out of the range of 2xx
//     return error.response.data.error;
//   } else {
//     // Something happened in setting up the request that triggered an Error
//     return error.message;
//   }
// }

export const fetchSpacesAsync = createAsyncThunk(
  'ipam/fetchSpaces',
  async (args, { rejectWithValue }) => {
    try {
      const response = await fetchSpaces(true);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const createSpaceAsync = createAsyncThunk(
  'ipam/createSpace',
  async (args, { rejectWithValue }) => {
    try {
      const response = await createSpace(args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const updateSpaceAsync = createAsyncThunk(
  'ipam/updateSpace',
  async (args, { rejectWithValue }) => {
    try {
      const response = await updateSpace(args.space, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const deleteSpaceAsync = createAsyncThunk(
  'ipam/deleteSpace',
  async (args, { rejectWithValue }) => {
    try {
      const response = await deleteSpace(args.space, args.force);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const createBlockAsync = createAsyncThunk(
  'ipam/createBlock',
  async (args, { rejectWithValue }) => {
    try {
      const response = await createBlock(args.space, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const updateBlockAsync = createAsyncThunk(
  'ipam/updateBlock',
  async (args, { rejectWithValue }) => {
    try {
      const response = await updateBlock(args.space, args.block, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const deleteBlockAsync = createAsyncThunk(
  'ipam/deleteBlock',
  async (args, { rejectWithValue }) => {
    try {
      const response = await deleteBlock(args.space, args.block, args.force);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const updateBlockNetworksAsync = createAsyncThunk(
  'ipam/updateBlockNetworks',
  async (args, { rejectWithValue }) => {
    try {
      const response = await updateBlockNetworks(args.space, args.block, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const createBlockExternalAsync = createAsyncThunk(
  'ipam/createBlockExternal',
  async (args, { rejectWithValue }) => {
    try {
      const response = await createBlockExternal(args.space, args.block, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const updateBlockExternalAsync = createAsyncThunk(
  'ipam/updateBlockExternal',
  async (args, { rejectWithValue }) => {
    try {
      const response = await updateBlockExternal(args.space, args.block, args.external, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const deleteBlockExternalAsync = createAsyncThunk(
  'ipam/deleteBlockExternal',
  async (args, { rejectWithValue }) => {
    try {
      const response = await deleteBlockExternal(args.space, args.block, args.external, args.force);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const createBlockExtSubnetAsync = createAsyncThunk(
  'ipam/createBlockExtSubnet',
  async (args, { rejectWithValue }) => {
    try {
      const response = await createBlockExtSubnet(args.space, args.block, args.external, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const updateBlockExtSubnetAsync = createAsyncThunk(
  'ipam/updateBlockExtSubnet',
  async (args, { rejectWithValue }) => {
    try {
      const response = await updateBlockExtSubnet(args.space, args.block, args.external, args.subnet, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const deleteBlockExtSubnetAsync = createAsyncThunk(
  'ipam/deleteBlockExtSubnet',
  async (args, { rejectWithValue }) => {
    try {
      const response = await deleteBlockExtSubnet(args.space, args.block, args.external, args.subnet, args.force);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const replaceBlockExtSubnetEndpointsAsync = createAsyncThunk(
  'ipam/replaceBlockExtSubnetEndpoints',
  async (args, { rejectWithValue }) => {
    try {
      const response = await replaceBlockExtSubnetEndpoints(args.space, args.block, args.external, args.subnet, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const createBlockResvAsync = createAsyncThunk(
  'ipam/createBlockResv',
  async (args, { rejectWithValue }) => {
    try {
      const response = await createBlockResv(args.space, args.block, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const deleteBlockResvsAsync = createAsyncThunk(
  'ipam/deleteBlockResvs',
  async (args, { rejectWithValue }) => {
    try {
      const response = await deleteBlockResvs(args.space, args.block, args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const fetchVNetsAsync = createAsyncThunk(
  'ipam/fetchVNets',
  async (args, { rejectWithValue }) => {
    try {
      const response = await fetchVNets();

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const fetchVHubsAsync = createAsyncThunk(
  'ipam/fetchVHubs',
  async (args, { rejectWithValue }) => {
    try {
      const response = await fetchVHubs();

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const fetchSubnetsAsync = createAsyncThunk(
  'ipam/fetchSubnets',
  async (args, { rejectWithValue }) => {
    try {
      const response = await fetchSubnets();

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const fetchEndpointsAsync = createAsyncThunk(
  'ipam/fetchEndpoints',
  async (args, { rejectWithValue }) => {
    try {
      const response = await fetchEndpoints();

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const fetchNetworksAsync = createAsyncThunk(
  'ipam/fetchNetworks',
  async (args, { rejectWithValue }) => {
    try {
      const response = await fetchNetworks();

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const refreshAllAsync = createAsyncThunk(
  'ipam/refreshAll',
  async (args, { rejectWithValue }) => {
    try {
      const response = await refreshAll();

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const getMeAsync = createAsyncThunk(
  'ipam/getMe',
  async (args, { rejectWithValue }) => {
    try {
      const response = await getMe();

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

export const updateMeAsync = createAsyncThunk(
  'ipam/updateMe',
  async (args, { rejectWithValue }) => {
    try {
      const response = await updateMe(args.body);

      return response;
    } catch (err) {
      return rejectWithValue(err);
    }
  }
);

/**
 * Stamps a Block with its row identity.
 *
 * A Block name is only unique within its Space, so the two are paired. This has
 * to be reapplied whenever either name changes, or the identity goes stale.
 */
const setBlockId = (block) => {
  block.id = `${block.name}@${block.parentSpace}`;

  return block;
};

export const ipamSlice = createSlice({
  name: 'ipam',
  initialState,
  // The `reducers` field lets us define reducers and generate associated actions
  reducers: {
    setUserId: (state, action) => {
      state.userId = action.payload
    },
    setDarkMode: (state, action) => {
      state.darkMode = action.payload
    },
    setThemePreview: (state, action) => {
      state.themePreview = action.payload
    },
    clearThemePreview: (state) => {
      state.themePreview = null
    }
  },
  // The `extraReducers` field lets the slice handle actions defined elsewhere,
  // including actions generated by createAsyncThunk or in other slices.
  extraReducers: (builder) => {
    builder
      .addCase(fetchSpacesAsync.fulfilled, (state, action) => {
        state.spaces = action.payload.map((space) => {
          if('size' in space && 'used' in space) {
            space.available = (space.size - space.used);
            space.utilization = Math.round((space.used / space.size) * 100) || 0;
          }

          space.blocks.map((block) => {
            block.parentSpace = space.name;
            block.available = (block.size - block.used);
            block.utilization = Math.round((block.used / block.size) * 100);

            return setBlockId(block);
          });

          return space;
        });
      })
      .addCase(fetchSpacesAsync.rejected, (state, action) => {
        console.log("fetchSpacesAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(createSpaceAsync.fulfilled, (state, action) => {
        const newSpace = action.payload;

        newSpace.size = 0;
        newSpace.used = 0;
        newSpace.available = 0;
        newSpace.utilization = 0;

        state.spaces.push(newSpace);
      })
      .addCase(createSpaceAsync.rejected, (state, action) => {
        console.log("createSpaceAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(updateSpaceAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const updatedSpace = action.payload;
        const spaceIndex = state.spaces.findIndex((x) => x.name === spaceName);

        if (spaceIndex > -1) {
          state.spaces[spaceIndex] = merge(state.spaces[spaceIndex], updatedSpace);

          if(spaceName !== updatedSpace.name) {
            state.spaces[spaceIndex].blocks = state.spaces[spaceIndex].blocks.map((block) => {
              if(block.parentSpace === spaceName) {
                block.parentSpace = updatedSpace.name;
              }

              return setBlockId(block);
            });

            const renameSpace = (network) => {
              if(Array.isArray(network.parentContainers)) {
                network.parentContainers = network.parentContainers.map((container) => (
                  container.space === spaceName ? { ...container, space: updatedSpace.name } : container
                ));
              }

              return network;
            };

            state.vNets = state.vNets.map(renameSpace);
            state.vHubs = state.vHubs.map(renameSpace);
          }
        }
      })
      .addCase(updateSpaceAsync.rejected, (state, action) => {
        console.log("updateSpaceAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(deleteSpaceAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;

        const spaceIndex = state.spaces.findIndex((space) => space.name === spaceName);

        if(spaceIndex > -1) {
          state.spaces.splice(spaceIndex, 1);
        }
      })
      .addCase(deleteSpaceAsync.rejected, (state, action) => {
        console.log("deleteSpaceAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(createBlockAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const spaceIndex = state.spaces.findIndex((x) => x.name === spaceName);
        const newBlock = action.payload;

        newBlock.size = 0;
        newBlock.used = 0;
        newBlock.parentSpace = spaceName;
        newBlock.available = 0;
        newBlock.utilization = 0;

        state.spaces[spaceIndex].blocks.push(setBlockId(newBlock));
      })
      .addCase(createBlockAsync.rejected, (state, action) => {
        console.log("createBlockAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(updateBlockAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const blockName = action.meta.arg.block;
        const updatedBlock = action.payload;
        const spaceIndex = state.spaces.findIndex((x) => x.name === spaceName);

        if (spaceIndex > -1) {
          const blockIndex = state.spaces[spaceIndex].blocks.findIndex((x) => x.name === blockName);

          if(blockIndex > -1) {
            state.spaces[spaceIndex].blocks[blockIndex] = merge(state.spaces[spaceIndex].blocks[blockIndex], updatedBlock);
            setBlockId(state.spaces[spaceIndex].blocks[blockIndex]);

            if(blockName !== updatedBlock.name) {
              const renameBlock = (network) => {
                if(Array.isArray(network.parentContainers)) {
                  network.parentContainers = network.parentContainers.map((container) => (
                    container.space === spaceName && container.block === blockName
                      ? { ...container, block: updatedBlock.name }
                      : container
                  ));
                }

                return network;
              };

              state.vNets = state.vNets.map(renameBlock);
              state.vHubs = state.vHubs.map(renameBlock);
            }
          }
        }
      })
      .addCase(updateBlockAsync.rejected, (state, action) => {
        console.log("updateBlockAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(deleteBlockAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const spaceIndex = state.spaces.findIndex((x) => x.name === spaceName);
        const blockName = action.meta.arg.block;

        const targetIndex = state.spaces[spaceIndex].blocks.findIndex((block) => block.name === blockName);

        if(targetIndex > -1) {
          state.spaces[spaceIndex].blocks.splice(targetIndex, 1);
        }
      })
      .addCase(deleteBlockAsync.rejected, (state, action) => {
        console.log("deleteBlockAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(updateBlockNetworksAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const blockName = action.meta.arg.block;

        const spaceIndex = state.spaces.findIndex((space) => space.name === spaceName);

        if(spaceIndex > -1) {
          const blockIndex = state.spaces[spaceIndex].blocks.findIndex((block) => block.name === blockName);

          if(blockIndex > -1) {
            state.spaces[spaceIndex].blocks[blockIndex].vnets = action.payload;
          }
        }

        // The engine derives parentContainers by cross referencing the Space
        // documents, so the networks are patched here rather than refetched.
        // Azure reports resource IDs with inconsistent casing.
        const associated = new Set(action.payload.map((network) => network.id.toLowerCase()));

        const reassociate = (network) => {
          const containers = Array.isArray(network.parentContainers) ? network.parentContainers : [];

          // This Block is dropped and re-added, so the payload decides membership.
          const others = containers.filter((container) => (
            !(container.space === spaceName && container.block === blockName)
          ));

          network.parentContainers = associated.has(network.id.toLowerCase())
            ? [...others, { space: spaceName, block: blockName }]
            : others;

          return network;
        };

        if(Array.isArray(state.vNets)) {
          state.vNets = state.vNets.map(reassociate);
        }

        if(Array.isArray(state.vHubs)) {
          state.vHubs = state.vHubs.map(reassociate);
        }
      })
      .addCase(updateBlockNetworksAsync.rejected, (state, action) => {
        console.log("updateBlockNetworksAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(createBlockExternalAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const spaceIndex = state.spaces.findIndex((x) => x.name === spaceName);
        const blockName = action.meta.arg.block;
        const newExternal = action.payload

        if(spaceIndex > -1) {
          const blockIndex = state.spaces[spaceIndex].blocks.findIndex((block) => block.name === blockName);

          if(blockIndex > -1) {
            state.spaces[spaceIndex].blocks[blockIndex].externals.push(newExternal);
          }
        }
      })
      .addCase(createBlockExternalAsync.rejected, (state, action) => {
        console.log("createBlockExternalAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(updateBlockExternalAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const blockName = action.meta.arg.block;
        const externalName = action.meta.arg.external;
        const updatedExternal = action.payload;
        const spaceIndex = state.spaces.findIndex((x) => x.name === spaceName);

        if (spaceIndex > -1) {
          const blockIndex = state.spaces[spaceIndex].blocks.findIndex((x) => x.name === blockName);

          if(blockIndex > -1) {
            const externalIndex = state.spaces[spaceIndex].blocks[blockIndex].externals.findIndex((x) => x.name === externalName);

            if(externalIndex > -1) {
              state.spaces[spaceIndex].blocks[blockIndex].externals[externalIndex] = merge(state.spaces[spaceIndex].blocks[blockIndex].externals[externalIndex], updatedExternal);
            }
          }
        }
      })
      .addCase(updateBlockExternalAsync.rejected, (state, action) => {
        console.log("updateBlockExternalAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(deleteBlockExternalAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const blockName = action.meta.arg.block;
        const externalName = action.meta.arg.external;

        const spaceIndex = state.spaces.findIndex((space) => space.name === spaceName);
        const blockIndex = state.spaces[spaceIndex].blocks.findIndex((block) => block.name === blockName);
        const externalIndex = state.spaces[spaceIndex].blocks[blockIndex].externals.findIndex((external) => external.name === externalName);

        if(externalIndex > -1) {
          state.spaces[spaceIndex].blocks[blockIndex].externals.splice(externalIndex, 1);
        }
      })
      .addCase(deleteBlockExternalAsync.rejected, (state, action) => {
        console.log("deleteBlockExternalAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(createBlockExtSubnetAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const spaceIndex = state.spaces.findIndex((x) => x.name === spaceName);
        const blockName = action.meta.arg.block;
        const blockIndex = state.spaces[spaceIndex].blocks.findIndex((block) => block.name === blockName);
        const externalName = action.meta.arg.external;
        const newSubnet = action.payload

        const externalIndex = state.spaces[spaceIndex].blocks[blockIndex].externals.findIndex((external) => external.name === externalName);

        if(externalIndex > -1) {
          state.spaces[spaceIndex].blocks[blockIndex].externals[externalIndex].subnets.push(newSubnet);
        }
      })
      .addCase(createBlockExtSubnetAsync.rejected, (state, action) => {
        console.log("createBlockExtSubnetAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(updateBlockExtSubnetAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const blockName = action.meta.arg.block;
        const externalName = action.meta.arg.external;
        const subnetName = action.meta.arg.subnet;
        const updatedSubnet = action.payload;
        const spaceIndex = state.spaces.findIndex((x) => x.name === spaceName);

        if (spaceIndex > -1) {
          const blockIndex = state.spaces[spaceIndex].blocks.findIndex((x) => x.name === blockName);

          if(blockIndex > -1) {
            const externalIndex = state.spaces[spaceIndex].blocks[blockIndex].externals.findIndex((x) => x.name === externalName);

            if(externalIndex > -1) {
              const subnetIndex = state.spaces[spaceIndex].blocks[blockIndex].externals[externalIndex].subnets.findIndex((x) => x.name === subnetName);

              if(subnetIndex > -1) {
                state.spaces[spaceIndex].blocks[blockIndex].externals[externalIndex].subnets[subnetIndex] = merge(state.spaces[spaceIndex].blocks[blockIndex].externals[externalIndex].subnets[subnetIndex], updatedSubnet);
              }
            }
          }
        }
      })
      .addCase(updateBlockExtSubnetAsync.rejected, (state, action) => {
        console.log("updateBlockExtSubnetAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(deleteBlockExtSubnetAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const blockName = action.meta.arg.block;
        const externalName = action.meta.arg.external;
        const subnetName = action.meta.arg.subnet;

        const spaceIndex = state.spaces.findIndex((space) => space.name === spaceName);
        const blockIndex = state.spaces[spaceIndex].blocks.findIndex((block) => block.name === blockName);
        const externalIndex = state.spaces[spaceIndex].blocks[blockIndex].externals.findIndex((external) => external.name === externalName);
        const subnetIndex = state.spaces[spaceIndex].blocks[blockIndex].externals[externalIndex].subnets.findIndex((subnet) => subnet.name === subnetName);

        if(subnetIndex > -1) {
          state.spaces[spaceIndex].blocks[blockIndex].externals[externalIndex].subnets.splice(subnetIndex, 1);
        }
      })
      .addCase(deleteBlockExtSubnetAsync.rejected, (state, action) => {
        console.log("deleteBlockExtSubnetAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(replaceBlockExtSubnetEndpointsAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const blockName = action.meta.arg.block;
        const externalName = action.meta.arg.external;
        const subnetName = action.meta.arg.subnet;

        const spaceIndex = state.spaces.findIndex((space) => space.name === spaceName);
        const blockIndex = state.spaces[spaceIndex].blocks.findIndex((block) => block.name === blockName);
        const externalIndex = state.spaces[spaceIndex].blocks[blockIndex].externals.findIndex((external) => external.name === externalName);
        const subnetIndex = state.spaces[spaceIndex].blocks[blockIndex].externals[externalIndex].subnets.findIndex((subnet) => subnet.name === subnetName);

        if(subnetIndex > -1) {
          state.spaces[spaceIndex].blocks[blockIndex].externals[externalIndex].subnets[subnetIndex].endpoints = action.payload;
        }
      })
      .addCase(replaceBlockExtSubnetEndpointsAsync.rejected, (state, action) => {
        console.log("replaceBlockExtSubnetEndpoints Rejected");
        console.log(action);
        throw action.payload;
      })

      .addCase(createBlockResvAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const spaceIndex = state.spaces.findIndex((x) => x.name === spaceName);
        const blockName = action.meta.arg.block;
        const newResv = action.payload

        delete newResv['space'];
        delete newResv['block'];
        delete newResv['tag'];

        const block = state.spaces[spaceIndex]?.blocks.find((block) => block.name === blockName);

        // A refresh that finishes first already has the new Reservation, or may have removed its Space or Block
        if(block && !block.resv.some((resv) => resv.id === newResv.id)) {
          block.resv.push(newResv);
        }
      })
      .addCase(createBlockResvAsync.rejected, (state, action) => {
        console.log("createBlockResvAsync Rejected");
        console.log(action);
        throw action.payload;
      })

      .addCase(deleteBlockResvsAsync.fulfilled, (state, action) => {
        const spaceName = action.meta.arg.space;
        const spaceIndex = state.spaces.findIndex((x) => x.name === spaceName);
        const blockName = action.meta.arg.block;
        const resvList = action.meta.arg.body;

        const blockIndex = state.spaces[spaceIndex].blocks.findIndex((block) => block.name === blockName);

        if(blockIndex > -1) {
          const updatedResv = state.spaces[spaceIndex].blocks[blockIndex].resv.map((resv) => {
            // The Engine skips Reservations that are already settled, so they keep their settled details here as well.
            if(resvList.includes(resv.id) && resv.settledAt === null) {
              resv.settledAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
              resv.settledBy = state.userId;
              resv.status = "canceledByUser";
            }

            return resv;
          });

          state.spaces[spaceIndex].blocks[blockIndex].resv = updatedResv;
        }
      })
      .addCase(deleteBlockResvsAsync.rejected, (state, action) => {
        console.log("deleteBlockResvsAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(fetchVNetsAsync.fulfilled, (state, action) => {
        const vnets = action.payload.map((vnet) => {
          vnet.available = (vnet.size - vnet.used);
          vnet.utilization = Math.round((vnet.used / vnet.size) * 100);
          // vnet.prefixes = vnet.prefixes.join(", ");

          return vnet;
        });

        const subnets = vnets.map((vnet) => {
          var subnetArray = [];

          vnet.subnets.forEach((subnet) => {
            const subnetDetails = {
              name: subnet.name,
              id: `${vnet.id}/subnets/${subnet.name}`,
              prefix: subnet.prefix,
              resourceGroup: vnet.resourceGroup,
              subscriptionId: vnet.subscriptionId,
              tenantId: vnet.tenantId,
              vnetName: vnet.name,
              vnetId: vnet.id,
              used: subnet.used,
              size: subnet.size,
              available: (subnet.size - subnet.used),
              utilization: Math.round((subnet.used / subnet.size) * 100),
              type: subnetMap[subnet.type]
            };

            subnetArray.push(subnetDetails);
          });

          return subnetArray;
        }).flat();

        state.vNets = vnets;

        state.subnets = subnets;
      })
      .addCase(fetchVNetsAsync.rejected, (state, action) => {
        console.log("fetchVNetsAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(fetchSubnetsAsync.fulfilled, (state, action) => {
        const subnets = action.payload.map((subnet) => {
          subnet.available = (subnet.size - subnet.used);
          subnet.utilization = Math.round((subnet.used / subnet.size) * 100);
          subnet.type = subnetMap[subnet.type];

          return subnet;
        });

        state.subnets = subnets;
      })
      .addCase(fetchSubnetsAsync.rejected, (state, action) => {
        console.log("fetchSubnetsAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(fetchEndpointsAsync.fulfilled, (state, action) => {
        state.endpoints = withEndpointKeys(action.payload);
      })
      .addCase(fetchEndpointsAsync.rejected, (state, action) => {
        console.log("fetchEndpointsAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(fetchNetworksAsync.fulfilled, (state, action) => {
        const vNetProvider = "Microsoft.Network/virtualNetworks";
        const vHubProvider = "Microsoft.Network/virtualHubs";

        const vNetData = action.payload.filter((x) => x.id.toLowerCase().includes(vNetProvider.toLowerCase()));
        const vHubData = action.payload.filter((x) => x.id.toLowerCase().includes(vHubProvider.toLowerCase()));

        const vnets = vNetData.map((vnet) => {
          vnet.available = (vnet.size - vnet.used);
          vnet.utilization = Math.round((vnet.used / vnet.size) * 100);
          // vnet.prefixes = vnet.prefixes.join(", ");

          return vnet;
        });

        state.vNets = vnets;

        const subnets = vNetData.map((vnet) => {
          var subnetArray = [];

          vnet.subnets.forEach((subnet) => {
            const subnetDetails = {
              name: subnet.name,
              id: `${vnet.id}/subnets/${subnet.name}`,
              prefix: subnet.prefix,
              resourceGroup: vnet.resourceGroup,
              subscriptionId: vnet.subscriptionId,
              tenantId: vnet.tenantId,
              vnetName: vnet.name,
              vnetId: vnet.id,
              used: subnet.used,
              size: subnet.size,
              available: (subnet.size - subnet.used),
              utilization: Math.round((subnet.used / subnet.size) * 100),
              type: subnetMap[subnet.type]
            };

            subnetArray.push(subnetDetails);
          });

          return subnetArray;
        }).flat();

        state.subnets = subnets;

        state.vHubs = vHubData;
      })
      .addCase(fetchNetworksAsync.rejected, (state, action) => {
        console.log("fetchNetworksAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(refreshAllAsync.fulfilled, (state, action) => {
        const vNetProvider = "Microsoft.Network/virtualNetworks";
        const vHubProvider = "Microsoft.Network/virtualHubs";

        state.refreshing = false;

        if(action.payload[0].status === 'fulfilled') {
          state.spaces = action.payload[0].value.map((space) => {
            if('size' in space && 'used' in space) {
              if(space.used === null) {
                space.used = 0;
              }

              space.available = (space.size - space.used);
              space.utilization = Math.round((space.used / space.size) * 100) || 0;
            }

            space.blocks.map((block) => {
              block.parentSpace = space.name;
              block.available = (block.size - block.used);
              block.utilization = Math.round((block.used / block.size) * 100);

              return setBlockId(block);
            });

            return space;
          });
        } else {
          state.spaces ??= [];
        }

        if(action.payload[1].status === 'fulfilled') {
          state.subscriptions = action.payload[1].value;
        } else {
          state.subscriptions ??= [];
        }

        if(action.payload[2].status === 'fulfilled') {
          const vNetData = action.payload[2].value.filter((x) => x.id.toLowerCase().includes(vNetProvider.toLowerCase()));
          const vHubData = action.payload[2].value.filter((x) => x.id.toLowerCase().includes(vHubProvider.toLowerCase()));

          const vnets = vNetData.map((vnet) => {
            vnet.available = (vnet.size - vnet.used);
            vnet.utilization = Math.round((vnet.used / vnet.size) * 100);
            // vnet.prefixes = vnet.prefixes.join(", ");

            return vnet;
          });

          state.vNets = vnets;

          const subnets = vNetData.map((vnet) => {
            var subnetArray = [];

            vnet.subnets.forEach((subnet) => {
              const subnetDetails = {
                name: subnet.name,
                id: `${vnet.id}/subnets/${subnet.name}`,
                prefix: subnet.prefix,
                resourceGroup: vnet.resourceGroup,
                subscriptionId: vnet.subscriptionId,
                tenantId: vnet.tenantId,
                vnetName: vnet.name,
                vnetId: vnet.id,
                used: subnet.used,
                size: subnet.size,
                available: (subnet.size - subnet.used),
                utilization: Math.round((subnet.used / subnet.size) * 100),
                type: subnetMap[subnet.type]
              };

              subnetArray.push(subnetDetails);
            });

            return subnetArray;
          }).flat();

          state.subnets = subnets;

          state.vHubs = vHubData;
        } else {
          state.vNets ??= [];
          state.subnets ??= [];
          state.vHubs ??= [];
        }

        if(action.payload[3].status === 'fulfilled') {
          state.endpoints = withEndpointKeys(action.payload[3].value);
        } else {
          state.endpoints ??= [];
        }
      })
      .addCase(refreshAllAsync.pending, (state) => {
        state.refreshing = true;
      })
      .addCase(refreshAllAsync.rejected, (state, action) => {
        state.refreshing = false;

        console.log("refreshAllAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(getMeAsync.fulfilled, (state, action) => {
        if(state.refreshInterval !== action.payload['apiRefresh']) {
          state.refreshInterval = action.payload['apiRefresh'];
        }

        if('darkMode' in action.payload) {
          if(state.darkMode !== action.payload['darkMode']) {
            state.darkMode = action.payload['darkMode']
          }
        }

        if('views' in action.payload) {
          if(!isEqual(state.viewSettings, action.payload['views'])) {
            state.viewSettings = action.payload['views'];
          }
        }

        state.objectId = action.payload['id'];
        state.isAdmin = action.payload['isAdmin'];
        state.roles = action.payload['roles'] ?? [];
        state.meLoaded = true;
      })
      .addCase(getMeAsync.rejected, (state, action) => {
        console.log("getMeAsync Rejected");
        console.log(action);
        throw action.payload;
      })
      .addCase(updateMeAsync.fulfilled, (state, action) => {
        action.meta.arg.body.forEach((update) => {
          const key = '/views/';
          const index = update.path.indexOf(key);

          if(index !== -1) {
            const viewName = update.path.substring(index + key.length);

            var newViewSettings = cloneDeep(state.viewSettings);

            if(update.op === 'remove') {
              delete newViewSettings[viewName];
            } else {
              newViewSettings[viewName] = update.value;
            }

            state.viewSettings = newViewSettings;
          }
        });
      })
      .addCase(updateMeAsync.rejected, (state, action) => {
        console.log("updateMeAsync Rejected");
        console.log(action);
        throw action.payload;
      });
  },
});

export const { setUserId, setDarkMode, setThemePreview, clearThemePreview } = ipamSlice.actions;

// The functions below are called selectors and allow us to select a value from
// the state. Selectors can also be defined inline where they're used instead of

export const getRefreshInterval = (state) => state.ipam.refreshInterval;
export const getViewSettings = (state) => state.ipam.viewSettings;
export const getObjectId = (state) => state.ipam.objectId;
export const getAdminStatus = (state) => state.ipam.isAdmin;
export const getRoles = (state) => state.ipam.roles;
export const getRefreshing = (state) => state.ipam.refreshing;
export const getDarkMode = (state) => state.ipam.darkMode;
export const getThemePreview = (state) => state.ipam.themePreview;
export const getThemeMode = (state) => state.ipam.themePreview ?? (state.ipam.darkMode ? 'dark' : 'light');
export const getMeLoaded = (state) => state.ipam.meLoaded;

export const selectSpaces = (state) => state.ipam.spaces;
// export const selectBlocks = (state) => state.ipam.blocks;
export const selectSubscriptions = (state) => state.ipam.subscriptions;
export const selectVNets = (state) => state.ipam.vNets;
export const selectVHubs = (state) => state.ipam.vHubs;
export const selectSubnets = (state) => state.ipam.subnets;
export const selectEndpoints = (state) => state.ipam.endpoints;

export const selectBlocks = createSelector(
  [selectSpaces],
  (spaces) => {
    return spaces?.reduce((acc, curr) => acc.concat(curr.blocks), []) || null;
  }
);

const getSpaceName = (_, spaceName) => spaceName;

export const selectSpaceBlocks = createSelector(
  [selectSpaces, getSpaceName],
  (spaces, spaceName) => {
    const targetSpace = spaces?.find(x => x.name === spaceName);

    return targetSpace?.blocks || null;
  }
);

export const selectNetworks = createSelector(
  [selectVNets, selectVHubs],
  (vnets, vhubs) => {
    return concat(vnets, vhubs);
  }
);

export const selectUpdatedVNets = createSelector(
  [selectSubscriptions, selectVNets],
  (subscriptions, vnets) => {
    return vnets?.map((vnet) => {
      var newVNet = cloneDeep(vnet);

      newVNet.subscriptionName = subscriptions?.find((x) => x.subscriptionId === vnet.subscriptionId)?.name || 'Unknown';

      // Flattened projections of parentContainers, for grid display, filtering and search.
      newVNet.parentSpaces = uniq(vnet.parentContainers?.map((container) => container.space) ?? []);
      newVNet.parentBlocks = vnet.parentContainers?.map((container) => container.block) ?? [];

      return newVNet;
    });
  }
);

export const selectUpdatedVHubs = createSelector(
  [selectSubscriptions, selectVHubs],
  (subscriptions, vhubs) => {
    return vhubs?.map((vhub) => {
      var newVHub = cloneDeep(vhub);

      newVHub.subscriptionName = subscriptions?.find((x) => x.subscriptionId === vhub.subscriptionId)?.name || 'Unknown';

      // Flattened projections of parentContainers, for grid display, filtering and search.
      newVHub.parentSpaces = uniq(vhub.parentContainers?.map((container) => container.space) ?? []);
      newVHub.parentBlocks = vhub.parentContainers?.map((container) => container.block) ?? [];

      return newVHub;
    });
  }
);

export const selectUpdatedSubnets = createSelector(
  [selectSubscriptions, selectSubnets],
  (subscriptions, subnets) => {
    return subnets?.map((subnet) => {
      var newSubnet = cloneDeep(subnet);

      newSubnet.subscriptionName = subscriptions?.find((x) => x.subscriptionId === subnet.subscriptionId)?.name || 'Unknown';

      return newSubnet;
    });
  }
);

export const selectUpdatedEndpoints = createSelector(
  [selectSubscriptions, selectEndpoints],
  (subscriptions, endpoints) => {
    return endpoints?.map((endpoint) => {
      var newEndpoint = cloneDeep(endpoint);

      newEndpoint.subscriptionName = subscriptions?.find((x) => x.subscriptionId === endpoint.subscriptionId)?.name || 'Unknown';

      return newEndpoint;
    });
  }
);

export const selectUpdatedNetworks = createSelector(
  [selectSubscriptions, selectNetworks],
  (subscriptions, networks) => {
    return networks?.map((network) => {
      var newNetwork = cloneDeep(network);

      newNetwork.subscriptionName = subscriptions?.find((x) => x.subscriptionId === network.subscriptionId)?.name || 'Unknown';

      return newNetwork;
    });
  }
);

// ============================================================================
// Drill-Down Index
// Pre-computed Sets of parent identities, used by DrillDownCellRenderer to
// decide whether a given row actually has children. These are keyed on
// identity rather than name, because only a Space name is unique on its own.
// ============================================================================

/**
 * Normalizes a value into a drill-down index key.
 *
 * ARM does not guarantee the casing of resource ID segments, so both sides of
 * a comparison are lowered before they are matched.
 */
export const drillKey = (value) => (value == null ? null : String(value).toLowerCase());

// A Block name is only unique within its Space, so the two are paired.
const blockDrillKey = (block, space) => drillKey(`${block}@${space}`);

export const selectDrillIndex = createSelector(
  [selectBlocks, selectVNets, selectVHubs, selectSubnets, selectEndpoints],
  (blocks, vnets, vhubs, subnets, endpoints) => ({
    blocksBySpace: new Set(blocks?.map((b) => drillKey(b.parentSpace)).filter(Boolean) ?? []),
    vnetsByBlock: new Set(
      vnets?.flatMap((v) => v.parentContainers?.map((c) => blockDrillKey(c.block, c.space)) ?? []) ?? []
    ),
    vhubsByBlock: new Set(
      vhubs?.flatMap((v) => v.parentContainers?.map((c) => blockDrillKey(c.block, c.space)) ?? []) ?? []
    ),
    subnetsByVNet: new Set(subnets?.map((s) => drillKey(s.vnetId)).filter(Boolean) ?? []),
    endpointsBySubnet: new Set(endpoints?.map((e) => drillKey(e.subnetId)).filter(Boolean) ?? []),
    endpointsByNetwork: new Set(endpoints?.map((e) => drillKey(e.vnetId)).filter(Boolean) ?? [])
  })
);

const getSettingName = (_, settingName) => settingName;

export const selectViewSetting = createSelector(
  [getViewSettings, getSettingName],
  (viewSettings, settingName) => {
    if(viewSettings !== null) {
      return (settingName in viewSettings) ? viewSettings[settingName] : {};
    }

    return null;
  }
);

export default ipamSlice.reducer;
