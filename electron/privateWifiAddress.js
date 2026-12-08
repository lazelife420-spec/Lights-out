// Private (randomised) Wi-Fi addresses. iPhone, Android and Windows can give
// each Wi-Fi network a made-up hardware address, and can change it ("rotating"
// on iOS 18+, "per connection" on some Android builds). A router block or
// Wi-Fi timer goes by that address, so a device that changes it rejoins as a
// "new" device and slips past. This is the most common way kids get around
// router parental controls (docs/WIFI_GUARD_ROUTERS.md, Private addresses).
//
// A made-up address has the "locally administered" bit set: the second hex
// digit of the first byte is 2, 6, A or E. A real factory address never does.
// Pure; shared by the desktop renderers and unit-tested in
// test/private-wifi-address.test.js. Nothing here blocks or changes anything.
const PrivateWifiAddress = (() => {
  'use strict';
  const MAC = /^([0-9a-f]{2})([:-][0-9a-f]{2}){5}$/i;
  function isPrivate(mac) {
    const text = typeof mac === 'string' ? mac.trim() : '';
    if (!MAC.test(text)) return false;
    return (parseInt(text.slice(0, 2), 16) & 0x02) === 0x02;
  }
  const SHORT = 'Private Wi-Fi address';
  const WHY = 'This device uses a private Wi-Fi address, which it can change. If it does, the router sees a new device and the block no longer applies.';
  const FIX = 'On the device, turn off the private address for your home Wi-Fi: iPhone/iPad: Settings › Wi-Fi › (i) › Private Wi-Fi Address › Off. Android: Settings › Wi-Fi › your network › Privacy › Use device MAC. Windows: Settings › Network › Wi-Fi › your network › Random hardware addresses › Off. Then add it again here.';
  return { isPrivate, SHORT, WHY, FIX };
})();
if (typeof module === 'object' && module.exports) module.exports = PrivateWifiAddress;
