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
  { id: 'fanisi-tea-fertilizer', title: 'Fanisi Tea Fertilizer NPK 25:5:5', aliases: ['fanisi tea fertilizer'], description: 'Tea-specific NPK 25:5:5 growth fertiliser for established tea bushes. Follow supplier and agronomist application guidance.', price: 140000, priceLabel: 'UGX 140,000 · 50 kg bag', category: 'Inputs', sourceUrl: 'https://aagrimarket.com/products/fanisi-tea-fertilizer/' },
  { id: 'stihl-tea-pruner', title: 'STIHL FT 250 Tea Pruner', aliases: ['ft 250'], description: 'Professional tea pruner listed by STIHL East Africa Uganda for maintaining large tea bushes. Confirm local stock and VAT-inclusive price.', price: 0, priceLabel: 'Request current Uganda quote', category: 'Equipment', sourceUrl: 'https://stihlea.co.ug/product-category/sowing-cutting/tea-pruner/' },
  { id: 'ntamu-tea-plucker', title: 'Tea Plucking Machine / Estate Harvester', aliases: ['estate harvester'], description: 'Tea and estate harvesting machinery sourced to order for East African buyers. Request machine details, inspection, landed cost and delivery quote.', price: 0, priceLabel: 'Request sourcing quote', category: 'Equipment', sourceUrl: 'https://ntamu.com/catalogue/machinery/estate-harvesters' },
];

async function fetchProductImage(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ChaiQMarketplace/1.0)', Accept: 'text/html' },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const html = await response.text();
    const match =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
      html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
    if (!match?.[1]) return null;
    const imageUrl = new URL(match[1], url).toString();
    return /^https:\/\//i.test(imageUrl) ? imageUrl : null;
  } catch {
    return null;
  }
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function extractCatalogueText(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function findLivePrice(text: string, aliases: string[]) {
  for (const alias of aliases) {
    const index = text.indexOf(normalize(alias));
    if (index < 0) continue;
    const nearby = text.slice(index, index + 180);
    const match = nearby.match(/UGX\s*:?\s*([\d,]+(?:\s*(?:-|–|to)\s*[\d,]+)?)/i);
    if (!match) continue;
    const firstNumber = match[1].match(/[\d,]+/);
    if (!firstNumber) continue;
    const amount = Number(firstNumber[0].replace(/,/g, ''));
    if (Number.isFinite(amount) && amount > 0) return { amount, label: 'UGX ' + match[1].trim() };
  }
  return null;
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
    if (response.ok) catalogueText = normalize(extractCatalogueText(await response.text()));
  } catch (error) {
    console.warn('[marketplace] supplier catalogue fetch failed', error);
  }

  const imageUrls = await Promise.all(ITEMS.map((item) => fetchProductImage(item.sourceUrl)));\n  const items = ITEMS.map((item, index) => {
    const livePrice = catalogueText ? findLivePrice(catalogueText, item.aliases) : null;
    const foundInLivePage = Boolean(livePrice);
    const currentPrice = livePrice?.amount ?? item.price;
    return {
      id: item.id,
      title: item.title,
      description: item.description,
      price: currentPrice,
      priceLabel: livePrice?.label || item.priceLabel || `UGX ${item.price.toLocaleString()}`,
      currency: 'UGX',
      category: item.category,
      seller: 'Odaah Marketplace',
      district: 'Uganda',
      sourceUrl: item.sourceUrl,\n      imageUrl: imageUrls[index],
      sourceName: 'Odaah Marketplace',
      sourceReachable: catalogueReachable,
      foundInLiveCatalogue: foundInLivePage,
      livePriceFound: Boolean(livePrice),
      listingType: 'external',
      priceNote: livePrice ? 'Price read from the supplier catalogue during this refresh. Confirm stock, size and delivery directly before paying.' : 'Last indexed supplier catalogue price; current live price could not be read. Confirm with seller before paying.',
      checkedAt,
    };
  });

  return res.status(200).json({
    items,
    count: items.length,
    checkedAt,
    refreshMinutes: 15,
    sources: [{ name: 'Odaah Marketplace', url: CATALOGUE_URL, reachable: catalogueReachable, httpStatus }],
    note: 'Supplier listings are imported from a public Ugandan agricultural marketplace catalogue. ChaiQ does not hold stock or guarantee availability.',
  });
}
