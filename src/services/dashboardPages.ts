import type { DatabaseDashboard } from './dashboardDatabase';
type Page = DatabaseDashboard & { orderCount?: number; start?: number };
export async function readDashboardPages(read: (offset: number, revision: number | null) => Promise<Page>) {
  const first = await read(0, null);
  const total = first.orderCount;
  if (total === undefined) return first;
  const invalid = () => new Error('Data order belum lengkap atau hak akses berubah. Muat ulang dashboard.');
  if (!first.payload || !Number.isSafeInteger(total) || total < 0 || first.start !== 0 ||
      first.payload.orders.length !== Math.min(total,1000)) throw invalid();
  const orders = first.payload.orders.slice();
  for (let offset = 1000; offset < total; offset += 3000) {
    const pages = await Promise.all([offset,offset+1000,offset+2000].filter(i=>i<total).map(async i=>{
      const page = await read(i, first.revision);
      if (!page.payload || page.role !== first.role || page.revision !== first.revision ||
          page.orderCount !== total || page.start !== i || page.payload.orders.length !== Math.min(1000,total-i))
        throw invalid();
      return page.payload.orders;
    }));
    for (const page of pages) orders.push(...page);
  }
  return {...first,payload:{...first.payload,orders}};
}
