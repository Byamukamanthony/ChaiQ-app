type ApiRequest = { method?: string };
type ApiResponse = {
  status: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
};

const SOURCES = [
  { id: 'gao', name: 'GAO Uganda', url: 'https://gao.co.ug/' },
  { id: 'odaah', name: 'Odaah / Nkoba Agro Inputs', url: 'https://odaah.com/prodhome.php' },
];

const PRODUCTS = [
  { id: 'gao-cp15', title: 'CP15 Evolution Sprayer', description: 'Manual agricultural pressure sprayer listed by GAO Uganda. Confirm capacity, stock and delivery with the seller.', price: 195000, category: 'Equipment', seller: 'GAO Uganda', district: 'Uganda', sourceUrl: 'https://gao.co.ug/', sourceName: 'GAO Uganda' },
  { id: 'gao-shovel', title: 'Metallic / Wooden Shovel', description: 'General farm digging and field maintenance tool listed by GAO Uganda.', price: 18000, category: 'Equipment', seller: 'GAO Uganda', district: 'Uganda', sourceUrl: 'https://gao.co.ug/', sourceName: 'GAO Uganda' },
  { id: 'gao-wheelbarrow', title: 'Farm Wheelbarrow', description: 'For moving harvested leaf containers, compost and farm materials. Listed by GAO Uganda.', price: 220000, category: 'Equipment', seller: 'GAO Uganda', district: 'Uganda', sourceUrl: 'https://gao.co.ug/', sourceName: 'GAO Uganda' },
  { id: 'gao-fork', title: 'Garden Fork', description: 'Field and nursery soil-working tool listed by GAO Uganda.', price: 19500, category: 'Equipment', seller: 'GAO Uganda', district: 'Uganda', sourceUrl: 'https://gao.co.ug/', sourceName: 'GAO Uganda' },
  { id: 'gao-boots', title: 'Safety Gumboots', description: 'Protective footwear for wet tea fields and muddy farm conditions. Listed by GAO Uganda.', price: 19000, category: 'Inputs', seller: 'GAO Uganda', district: 'Uganda', sourceUrl: 'https://gao.co.ug/', sourceName: 'GAO Uganda' },
  { id: 'gao-tarpaulin', title: 'Farm Tarpaulin', description: 'Ground cover for handling and protecting farm materials. Listed by GAO Uganda.', price: 146000, category: 'Inputs', seller: 'GAO Uganda', district: 'Uganda', sourceUrl: 'https://gao.co.ug/', sourceName: 'GAO Uganda' },
  { id: 'gao-agriscope', title: 'Agriscope Knapsack Sprayer', description: 'Backpack sprayer listed by GAO Uganda. Confirm model, capacity and suitability with the supplier.', price: 73000, category: 'Equipment', seller: 'GAO Uganda', district: 'Uganda', sourceUrl: 'https://gao.co.ug/', sourceName: 'GAO Uganda' },
  { id: 'odaah-pruner', title: 'Hand Pruner', description: 'Pruning tool listed in the Odaah / Nkoba Agro Inputs catalogue.', price: 20000, category: 'Equipment', seller: 'Nkoba Agro Inputs', district: 'Uganda', sourceUrl: 'https://odaah.com/pagedetails.php?busname=Nkoba+Agro+Inputs&page=6', sourceName: 'Odaah / Nkoba Agro Inputs' },
  { id: 'odaah-pruning-saw', title: 'Pruning Saw', description: 'Hand pruning saw listed in the Odaah / Nkoba Agro Inputs catalogue.', price: 25000, category: 'Equipment', seller: 'Nkoba Agro Inputs', district: 'Uganda', sourceUrl: 'https://odaah.com/pagedetails.php?busname=Nkoba+Agro+Inputs&page=6', sourceName: 'Odaah / Nkoba Agro Inputs' },
  { id: 'odaah-sprayer20', title: 'Backpack Pressure Sprayer 20L', description: '20-litre backpack pressure sprayer listed by Nkoba Agro Inputs.', price: 80000, category: 'Equipment', seller: 'Nkoba Agro Inputs', district: 'Uganda', sourceUrl: 'https://odaah.com/pagedetails.php?busname=Nkoba+Agro+Inputs&page=6', sourceName: 'Odaah / Nkoba Agro Inputs' },
  { id: 'odaah-gloves', title: 'Farm Gloves', description: 'Protective work gloves listed in the Odaah agricultural inputs catalogue. Confirm material and size.', price: 5000, category: 'Inputs', seller: 'Odaah', district: 'Uganda', sourceUrl: 'https://odaah.com/prodhome.php', sourceName: 'Odaah' },
  { id: 'odaah-panga', title: 'Panga', description: 'General field clearing and farm maintenance tool listed in the Odaah catalogue.', price: 10000, category: 'Equipment', seller: 'Odaah', district: 'Uganda', sourceUrl: 'https://odaah.com/prodhome.php', sourceName: 'Odaah' },
];

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=1800');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const checkedAt = new Date().toISOString();
  const sourceChecks = await Promise.all(SOURCES.map(async (source) => {
    try {
      const response = await fetch(source.url, {
        method: 'GET',
        headers: { 'User-Agent': 'ChaiQ-Uganda-Agriculture-Marketplace/1.0', Accept: 'text/html' },
        signal: AbortSignal.timeout(7000),
      });
      return { ...source, reachable: response.ok, httpStatus: response.status };
    } catch {
      return { ...source, reachable: false, httpStatus: null };
    }
  }));

  const items = PRODUCTS.map((item) => {
    const source = sourceChecks.find((entry) => entry.name === item.sourceName);
    return {
      ...item,
      currency: 'UGX',
      status: 'Available',
      listingType: 'external',
      sourceReachable: Boolean(source?.reachable),
      priceNote: 'Price shown on supplier catalogue when checked; confirm current price and stock with seller.',
      checkedAt,
    };
  });

  return res.status(200).json({
    items,
    count: items.length,
    checkedAt,
    refreshMinutes: 15,
    sources: sourceChecks,
    note: 'External supplier catalogue listings. ChaiQ does not hold stock or guarantee availability; contact the supplier to confirm.',
  });
}
