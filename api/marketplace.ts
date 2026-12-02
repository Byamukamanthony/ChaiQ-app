type ApiRequest = { method?: string };
type ApiResponse = {
  status: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
};

const CATALOGUE_URL = 'https://odaah.com/prodhome.php';
const ITEMS = [
  { id: 'odaah-boots', title: 'Gumboots', aliases: ['gum boots', 'gumboots'], description: 'Protective footwear for wet tea fields and muddy farm work. Confirm size and exact variant with the seller.', price: 15000, priceLabel: 'UGX 15,000 (catalogue lists variants)', category: 'Inputs', sourceUrl: 'https://odaah.com/show_case.php?product=p-9420' },
  { id: 'odaah-mask', title: 'Full Facial Mask', aliases: ['full facial mask'], description: 'Protective face mask listed by the agricultural inputs supplier. Confirm the type and suitability for the task before purchase.', price: 20000, category: 'Inputs', sourceUrl: 'https://odaah.com/show_case.php?product=p-5312' },
  { id: 'odaah-gloves', title: 'Farm Gloves', aliases: ['gloves'], description: 'Protective work gloves for routine field and farm handling. Confirm material, size and intended use with the seller.', price: 5000, category: 'Inputs', sourceUrl: 'https://odaah.com/show_case.php?product=p-4795' },
  { id: 'odaah-pruner', title: 'Hand Pruner', aliases: ['pruner'], description: 'Hand pruning tool listed in the supplier catalogue for routine plant and garden maintenance.', price: 20000, category: 'Equipment', sourceUrl: 'https://odaah.com/show_case.php?product=p-13140' },
  { id: 'odaah-hand-spray', title: 'Hand Sprayer', aliases: ['hand spray'], description: 'Handheld sprayer listed by the supplier. Catalogue price varies by model; confirm the exact type before ordering.', price: 6000, priceLabel: 'UGX 6,000–12,000', category: 'Equipment', sourceUrl: 'https://odaah.com/show_case.php?product=p-3672' },
  { id: 'odaah-fork', title: 'Garden Fork', aliases: ['garden fork'], description: 'Field and nursery soil-working tool listed in the agricultural inputs catalogue.', price: 10000, category: 'Equipment', sourceUrl: 'https://odaah.com/show_case.php?product=p-7890' },
  { id: 'odaah-pruning-saw', title: 'Pruning Saw', aliases: ['prunings saw', 'pruning saw'], description: 'Hand pruning saw listed in the supplier catalogue for farm and garden maintenance.', price: 25000, category: 'Equipment', sourceUrl: 'https://odaah.com/show_case.php?product=p-12823' },
  { id: 'odaah-sickle', title: 'Sickle', aliases: ['sickle'], description: 'Traditional hand tool listed for general field and vegetation maintenance.', price: 6000, category: 'Equipment', sourceUrl: 'https://odaah.com/show_case.php?product=p-2285' },
  { id: 'odaah-panga', title: 'Panga', aliases: ['panga'], description: 'General field-clearing and farm maintenance tool listed by the supplier.', price: 10000, category: 'Equipment', sourceUrl: 'https://odaah.com/show_case.php?product=p-9864' },
  { id: 'odaah-hoe', title: 'Hoe', aliases: ['hoe'], description: 'Basic farm hand tool listed in the supplier catalogue for general field maintenance.', price: 15000, category: 'Equipment', sourceUrl: 'https://odaah.com/show_case.php?product=p-8204' },
];

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=1800');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const checkedAt = new Date().toISOString();
  let catalogueReachable = false;
  let catalogueText = '';
  let httpStatus: number | null = null;
  try {
    const response = await fetch(CATALOGUE_URL, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ChaiQMarketplace/1.0)', Accept: 'text/html' },
      signal: AbortSignal.timeout(9000),
    });
    httpStatus = response.status;
    catalogueReachable = response.ok;
    if (response.ok) catalogueText = normalize(await response.text());
  } catch (error) {
    console.warn('[marketplace] supplier catalogue fetch failed', error);
  }

  const items = ITEMS.map((item) => {
    const foundInLivePage = catalogueText
      ? item.aliases.some((alias) => catalogueText.includes(normalize(alias)))
      : false;
    return {
      id: item.id,
      title: item.title,
      description: item.description,
      price: item.price,
      priceLabel: item.priceLabel || `UGX ${item.price.toLocaleString()}`,
      currency: 'UGX',
      category: item.category,
      seller: 'Odaah / Nkoba Agro Inputs',
      district: 'Uganda',
      sourceUrl: item.sourceUrl,
      sourceName: 'Odaah / Nkoba Agro Inputs',
      sourceReachable: catalogueReachable,
      foundInLiveCatalogue: foundInLivePage,
      listingType: 'external',
      priceNote: 'Supplier catalogue price; confirm today’s price, stock, size and delivery directly before paying.',
      checkedAt,
    };
  });

  return res.status(200).json({
    items,
    count: items.length,
    checkedAt,
    refreshMinutes: 15,
    sources: [{ name: 'Odaah / Nkoba Agro Inputs', url: CATALOGUE_URL, reachable: catalogueReachable, httpStatus }],
    note: 'Supplier listings are imported from a public Ugandan agricultural marketplace catalogue. ChaiQ does not hold stock or guarantee availability.',
  });
}
