import { TrackingOrder } from '../types';

/**
 * Display-layer formatting for buyer names (per Parser_Parity_Spec Section 1.4:
 * keep business/display formatting in the UI layer rather than mutating parser output).
 */
export function formatBuyerDisplay(
  order: Pick<TrackingOrder, 'buyer' | 'gpsCustNo' | 'siCode'>
): string {
  const rawBuyer = order.buyer || 'Buyer Umum';
  const gps = order.gpsCustNo?.trim();
  const si = order.siCode?.trim();

  if (/adidas\s*america/i.test(rawBuyer) && (gps || si)) {
    if (gps && si) {
      return gps === si ? `${gps} (SI ${si})` : `GPS ${gps} · SI ${si}`;
    }
    return gps ? `GPS ${gps}` : `SI ${si}`;
  }

  return rawBuyer;
}
