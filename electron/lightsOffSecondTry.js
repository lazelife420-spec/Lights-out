'use strict';

// Lights-off second try. Routines in other smart-home apps are often reported
// to "leave one lamp on"; a Wi-Fi or Zigbee command can be lost. When the
// final light-off of a real run did not confirm every light, Lights Out sends
// the same off once more before the power request, and the proof says so.
//
// - Only a definite "some lights did not confirm" result is tried again
//   (PARTIAL, ALL_FAILED, ERROR, a network error). A timeout is not: the
//   bridge is not answering, and a second wait would only hold the shutdown.
// - Exactly one second try. Each try stays bounded by the caller's own
//   timeout, so the power request waits at most one more bound.
// - Nothing here touches a light: switchOff is the caller's bounded light-off.

const RETRY_CODES = new Set(['PARTIAL', 'ALL_FAILED', 'ERROR', 'NETWORK_ERROR', 'DEVICE_REJECTED', 'UNKNOWN']);

function worthSecondTry(res) {
  if (!res || typeof res !== 'object' || res.success === true) return false;
  if (res.timedOut === true) return false;
  return RETRY_CODES.has(typeof res.code === 'string' ? res.code : 'UNKNOWN');
}

async function lightsOffWithSecondTry(switchOff, { stillCurrent = () => true } = {}) {
  const first = await switchOff();
  if (!worthSecondTry(first) || !stillCurrent()) return { result: first, attempts: 1 };
  const second = await switchOff();
  return { result: second, attempts: 2, firstCode: typeof first.code === 'string' ? first.code.slice(0, 40) : 'UNKNOWN' };
}

module.exports = { RETRY_CODES, worthSecondTry, lightsOffWithSecondTry };
