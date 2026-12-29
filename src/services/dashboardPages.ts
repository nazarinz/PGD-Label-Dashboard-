import type { DatabaseDashboard } from './dashboardDatabase';
type Page = DatabaseDashboard & { orderCount?: number; start?: number };
export async function readDashboardPages(read: (offset: number, revision: number | null) => Promise<Page>) {
  const fetchPage = async (start: number, revision: number | null) => {
    for (let attempt=0; ; attempt++) {
      try { return await read(start,revision); }
      catch (error) {
        if (attempt >= 2 || (error as {code?:string})?.code !== '57014') throw error;
        await new Promise(resolve=>setTimeout(resolve, 600 * (attempt+1)));
      }
    }
  };
  const first = await fetchPage(0, null);
  const total = first.orderCount;
  if (total === undefined) return first;
  const invalid = () => new Error('Data order belum lengkap atau hak akses berubah. Muat ulang dashboard.');
  if (!first.payload || !Number.isSafeInteger(total) || total < 0 || first.start !== 0 ||
      first.payload.orders.length !== Math.min(total,1000)) throw invalid();
  const orders = first.payload.orders.slice();
  for (let i = 1000; i < total; i += 1000) {
    const page = await fetchPage(i, first.revision);
    if (!page.payload || page.role !== first.role || page.revision !== first.revision ||
        page.orderCount !== total || page.start !== i || page.payload.orders.length !== Math.min(1000,total-i))
      throw invalid();
    orders.push(...page.payload.orders);
  }
  return {...first,payload:{...first.payload,orders}};
}
