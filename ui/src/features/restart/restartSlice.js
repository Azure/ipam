import { createSlice } from '@reduxjs/toolkit';

// Drives the full-screen service-restart gate. The gate component owns the
// timeline; this slice just records that a restart is in progress and what ends it.
const initialState = {
  active: false,
  reason: 'the update', // human-readable noun phrase shown in the overlay (display only)
  // From the response of the action that restarts the service (see restartBaseline)
  baseline: null,
};

export const restartSlice = createSlice({
  name: 'restart',
  initialState,
  reducers: {
    beginServiceRestart: (state, action) => {
      state.active = true;
      state.reason = action.payload?.reason ?? 'the update';
      state.baseline = action.payload.baseline;
    },
    endServiceRestart: (state) => {
      state.active = false;
    },
  },
});

export const { beginServiceRestart, endServiceRestart } = restartSlice.actions;

export const getRestart = (state) => state.restart;

export default restartSlice.reducer;
