import { Fragment } from 'react';
import { Link, useLocation } from "react-router";

import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import Box from '@mui/material/Box';

import Planner from '@/features/tools/planner/Planner';
import Generator from '@/features/tools/generator/Generator';
import AddressMap from '@/features/tools/addressMap/AddressMap';

function TabPanel(props) {
  const { children, value, index, ...other } = props;

  return (
    <div
      role="tabpanel"
      hidden={value !== index}
      id={`simple-tabpanel-${index}`}
      aria-labelledby={`simple-tab-${index}`}
      {...other}
    >
      {value === index && (
        <Box sx={{ height: 'calc(100vh - 112px)' }}>
          {children}
        </Box>
      )}
    </div>
  );
}

function a11yProps(index) {
  return {
    id: `simple-tab-${index}`,
    'aria-controls': `simple-tabpanel-${index}`,
  };
}

export default function ToolsTabs() {
  const allTabs = ['/tools/planner', '/tools/generator', '/tools/map'];

  let location = useLocation();

  return (
    <Box sx={{ width: '100%', height: 'calc(100vh - 137px)'}}>
      <Fragment>
        <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
          <Tabs value={allTabs.indexOf(location.pathname)}>
            <Tab label="Planner" component={Link} to={allTabs[0]} {...a11yProps(0)} />
            <Tab label="Generator" component={Link} to={allTabs[1]} {...a11yProps(1)} />
            <Tab label="Address Map" component={Link} to={allTabs[2]} {...a11yProps(2)} />
          </Tabs>
        </Box>
        <TabPanel value={allTabs.indexOf(location.pathname)} index={0}><Planner /></TabPanel>
        <TabPanel value={allTabs.indexOf(location.pathname)} index={1}><Generator /></TabPanel>
        <TabPanel value={allTabs.indexOf(location.pathname)} index={2}><AddressMap /></TabPanel>
      </Fragment>
    </Box>
  );
}
