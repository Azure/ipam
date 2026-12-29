import { memo, useMemo, useState } from "react";

import { Button } from "@mui/material";

import { availableSubnets, CIDR_REGEX } from "@/utils/ip";

import RangeCard, { RangeCardArea } from "../RangeCard";
import SubnetDetails from "./SubnetDetails";
import SubnetTiles from "./SubnetTiles";

const ipv4Pattern = new RegExp(CIDR_REGEX);

/**
 * The ranges an address space can be split into, down to a mask, with a card about the one that's selected. Give it
 * a key that identifies the address space, so the card closes when another is chosen.
 *
 * Only re-renders when what it shows changes, so typing in the fields above doesn't redraw every tile.
 */
const SubnetPlan = memo(function SubnetPlan({ network, prefix, mask, subnets }) {
  const [picked, setPicked] = useState(null);

  // A subnet without an IPv4 range uses none of the address space
  const ipv4Subnets = useMemo(() => subnets.filter((subnet) => ipv4Pattern.test(subnet.prefix)), [subnets]);

  const ranges = useMemo(() => (
    availableSubnets(prefix, mask, ipv4Subnets.map((subnet) => subnet.prefix))
  ), [prefix, mask, ipv4Subnets]);

  const range = picked && ranges.find((x) => x.cidr === picked.cidr);

  // Closed for good, rather than hidden, or the card would come back if the range did
  if (picked && !range) {
    setPicked(null);
  }

  const closeCard = () => {
    setPicked(null);
  };

  // Selecting the same range again, or the space between them, closes the card
  const handleSelect = (tile) => {
    const cidr = tile?.dataset.cidr;

    setPicked(tile && cidr !== picked?.cidr ? { cidr, tile } : null);
  };

  return (
    <RangeCardArea open={Boolean(picked)} onClose={closeCard}>
      <SubnetTiles ranges={ranges} selected={range?.cidr} onSelect={handleSelect} />
      {range && (
        <RangeCard
          cidr={range.cidr}
          copyable={!range.overlap}
          anchorEl={picked.tile}
          useSides
          actions={<Button size="small" onClick={closeCard}>Close</Button>}
        >
          <SubnetDetails network={network} prefix={prefix} cidr={range.cidr} subnets={ipv4Subnets} />
        </RangeCard>
      )}
    </RangeCardArea>
  );
});

export default SubnetPlan;
