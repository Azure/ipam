export const CIDR_REGEX = "^(([0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])\\.){3}([0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])(/(3[0-2]|[1-2][0-9]|[0-9]))$";

export const cidrMasks = [
  { name: '/8', value: 8},
  { name: '/9', value: 9},
  { name: '/10', value: 10},
  { name: '/11', value: 11},
  { name: '/12', value: 12},
  { name: '/13', value: 13},
  { name: '/14', value: 14},
  { name: '/15', value: 15},
  { name: '/16', value: 16},
  { name: '/17', value: 17},
  { name: '/18', value: 18},
  { name: '/19', value: 19},
  { name: '/20', value: 20},
  { name: '/21', value: 21},
  { name: '/22', value: 22},
  { name: '/23', value: 23},
  { name: '/24', value: 24},
  { name: '/25', value: 25},
  { name: '/26', value: 26},
  { name: '/27', value: 27},
  { name: '/28', value: 28},
  { name: '/29', value: 29},
  { name: '/30', value: 30},
  { name: '/31', value: 31},
  { name: '/32', value: 32}
];

function int2ip (ipInt) {
  return ((ipInt >>> 24) + '.' + ((ipInt >> 16) & 255) + '.' + ((ipInt >> 8) & 255) + '.' + (ipInt & 255));
}

function ip2int(ip) {
  return ip.split('.').reduce((ipInt, octet) => (ipInt << 8) + parseInt(octet, 10), 0) >>> 0;
}

function getIpRangeForSubnet(cidr) {
  // Split CIDR into Network & Mask
  var cidrParts = cidr.split('/');
  // Get Address as a 32-bit Unsigned Integer
  var addr32 = ip2int(cidrParts[0]);
  // Create Bitmask Representing Subnet
  var mask = ((~0 << (32 - +cidrParts[1])) >>> 0);

  // Apply Bitmask to 32-bit Addresses
  var results = {
    start: int2ip((addr32 & mask) >>> 0),
    end: int2ip((addr32 | ~mask) >>> 0)
  };

  return results;
}

export function getSubnetSize(cidr) {
  var mask = parseInt(cidr.split('/')[1], 10);
  var size = Math.pow(2, (32 - mask));

  return size;
}

export function isSubnetOverlap(subnetCIDR, existingSubnetCIDR) {
  var ipRangeforCurrent = getIpRangeForSubnet(subnetCIDR);

  var isOverlap = existingSubnetCIDR.map(subnet => {
    var ipRange = getIpRangeForSubnet(subnet);

    if((ip2int(ipRangeforCurrent.start) >= ip2int(ipRange.start) && ip2int(ipRangeforCurrent.start) <= ip2int(ipRange.end)) || (ip2int(ipRangeforCurrent.end) >= ip2int(ipRange.start) && ip2int(ipRangeforCurrent.end) <= ip2int(ipRange.end)) ||  (ip2int(ipRange.start) >= ip2int(ipRangeforCurrent.start) && ip2int(ipRange.start) <= ip2int(ipRangeforCurrent.end)) || (ip2int(ipRange.end) >= ip2int(ipRangeforCurrent.start) && ip2int(ipRange.end) <= ip2int(ipRangeforCurrent.end))) {
      return true;
    }

    return false;
  }).some(item => item === true);

  return isOverlap;
}

export function expandCIDR(cidr) {
  var ipList = [];

  const {start, end} = getIpRangeForSubnet(cidr);

  for (let ipNum = ip2int(start); ipNum <= ip2int(end); ipNum++) {
    ipList.push(int2ip(ipNum));
  }

  return ipList;
}

export function isSubnetOf(childCIDR, parentCIDR) {
  const parentRange = getIpRangeForSubnet(parentCIDR);
  const childRange = getIpRangeForSubnet(childCIDR);

  const parentStart = ip2int(parentRange.start);
  const parentEnd = ip2int(parentRange.end);

  const childStart = ip2int(childRange.start);
  const childEnd = ip2int(childRange.end);

  const isSubnet = (parentStart <= childStart) && (parentEnd >= childEnd);

  return isSubnet;
}

function findSubnets(targetCidr, targetMask, existingSubnets) {
  var address = targetCidr.split('/')[0];
  var currentMask = parseInt(targetCidr.split('/')[1], 10);
  var addressBytes = address.split('.');
  var pos = Math.floor(currentMask / 8)
  var posInt = parseInt(addressBytes[pos], 10);
  var max = Math.pow(2, 8 - (currentMask % 8));
  var step = max / 2;

  var results = [];

  for (var i = posInt; i < (max + posInt); i += step) {
    addressBytes[pos] = i;

    var newNetwork = addressBytes.join('.');
    var newMask = (currentMask + 1);
    var newCidr = newNetwork + '/' + newMask;

    var newAddress = {
      cidr: newCidr,
      network: newNetwork,
      mask: newMask,
      overlap: isSubnetOverlap(newCidr, existingSubnets)
    };

    results.push(newAddress);

    if((currentMask + 1) < targetMask) {
      results = results.concat(findSubnets(newAddress.cidr, targetMask, existingSubnets));
    }
  }

  return results;
}

export function availableSubnets(targetCidr, targetMask, existingSubnets) {
  var cidrNetwork = targetCidr.split('/')[0];
  var cidrMask = parseInt(targetCidr.split('/')[1], 10);

  var subnets = [];

  if (targetMask >= cidrMask) {
    subnets.push(
      {
        cidr: targetCidr,
        network: cidrNetwork,
        mask: cidrMask,
        overlap: isSubnetOverlap(targetCidr, existingSubnets)
      }
    );
  }

  if (targetMask > cidrMask) {
    subnets = subnets.concat(findSubnets(targetCidr, targetMask, existingSubnets));
  }

  return subnets.sort((a, b) => {
    let netA = ip2int(a.network);
    let netB = ip2int(b.network);

    if (a.mask < b.mask)
      return -1
    else if (a.mask > b.mask)
      return 1
    else if (a.mask === b.mask)
      if (netA > netB)
        return 1
      else
        return -1

    return 0;
  });
}
