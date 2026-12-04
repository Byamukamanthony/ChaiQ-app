type ApiRequest = { method?: string };
type ApiResponse = {
  status: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
};

interface CatalogueItem {
  id: string;
  title: string;
  aliases: string[];
  description: string;
  price: number;
  priceLabel?: string;
  category: 'Inputs' | 'Equipment' | 'Leaves' | 'Services' | 'Other';
  seller: string;
  sourceName: string;
  imageKey: 'fertilizer' | 'plucker' | 'sprayer' | 'pruning' | 'basket' | 'leaves';
  sourceUrl: string;
}

const CATALOGUE_URL = 'https://odaah.com/prodhome.php';
const ITEMS: CatalogueItem[] = [
  {
    id: 'odaah-boots',
    title: 'Gumboots',
    aliases: ['gum boots', 'gumboots'],
    description: 'Protective waterproof footwear for wet Ugandan tea estates and muddy slopes. Confirm boot size with the seller.',
    price: 15000,
    priceLabel: 'UGX 15,000 (variants)',
    category: 'Inputs',
    seller: 'Odaah Marketplace',
    sourceName: 'Odaah Marketplace',
    imageKey: 'leaves',
    sourceUrl: 'https://odaah.com/show_case.php?product=p-9420',
  },
  {
    id: 'odaah-mask',
    title: 'Full Facial Mask',
    aliases: ['full facial mask'],
    description: 'Protective respirator face mask listed by Ugandan farm inputs supplier for foliar spraying safety.',
    price: 20000,
    category: 'Inputs',
    seller: 'Odaah Marketplace',
    sourceName: 'Odaah Marketplace',
    imageKey: 'sprayer',
    sourceUrl: 'https://odaah.com/show_case.php?product=p-5312',
  },
  {
    id: 'odaah-gloves',
    title: 'Farm Gloves',
    aliases: ['gloves'],
    description: 'Protective work gloves for pruning, nursery handling, and agro-input mixing in tea gardens.',
    price: 5000,
    category: 'Inputs',
    seller: 'Odaah Marketplace',
    sourceName: 'Odaah Marketplace',
    imageKey: 'pruning',
    sourceUrl: 'https://odaah.com/show_case.php?product=p-4795',
  },
  {
    id: 'odaah-pruner',
    title: 'Hand Pruner',
    aliases: ['pruner'],
    description: 'Hand pruning secateurs listed in the supplier catalogue for routine tea bush tipping and nursery shaping.',
    price: 20000,
    category: 'Equipment',
    seller: 'Odaah Marketplace',
    sourceName: 'Odaah Marketplace',
    imageKey: 'pruning',
    sourceUrl: 'https://odaah.com/show_case.php?product=p-13140',
  },
  {
    id: 'odaah-hand-spray',
    title: 'Hand Sprayer',
    aliases: ['hand spray'],
    description: 'Handheld crop sprayer for targeted fungicide and foliar booster application. Confirm tank model before ordering.',
    price: 6000,
    priceLabel: 'UGX 6,000–12,000',
    category: 'Equipment',
    seller: 'Odaah Marketplace',
    sourceName: 'Odaah Marketplace',
    imageKey: 'sprayer',
    sourceUrl: 'https://odaah.com/show_case.php?product=p-3672',
  },
  {
    id: 'odaah-fork',
    title: 'Garden Fork',
    aliases: ['garden fork'],
    description: 'Field and tea nursery soil-aeration fork listed in the Ugandan agricultural inputs catalogue.',
    price: 10000,
    category: 'Equipment',
    seller: 'Odaah Marketplace',
    sourceName: 'Odaah Marketplace',
    imageKey: 'pruning',
    sourceUrl: 'https://odaah.com/show_case.php?product=p-7890',
  },
  {
    id: 'odaah-pruning-saw',
    title: 'Pruning Saw',
    aliases: ['prunings saw', 'pruning saw'],
    description: 'Curved hand pruning saw for heavy shade tree and mature tea frame maintenance.',
    price: 25000,
    category: 'Equipment',
    seller: 'Odaah Marketplace',
    sourceName: 'Odaah Marketplace',
    imageKey: 'pruning',
    sourceUrl: 'https://odaah.com/show_case.php?product=p-12823',
  },
  {
    id: 'odaah-sickle',
    title: 'Sickle',
    aliases: ['sickle'],
    description: 'Curved hand sickle listed for field boundary brushing and inter-row weed management.',
    price: 6000,
    category: 'Equipment',
    seller: 'Odaah Marketplace',
    sourceName: 'Odaah Marketplace',
    imageKey: 'pruning',
    sourceUrl: 'https://odaah.com/show_case.php?product=p-2285',
  },
  {
    id: 'odaah-panga',
    title: 'Panga',
    aliases: ['panga'],
    description: 'Heavy-duty agricultural panga for land clearing, mulch preparation, and estate path maintenance.',
    price: 10000,
    category: 'Equipment',
    seller: 'Odaah Marketplace',
    sourceName: 'Odaah Marketplace',
    imageKey: 'pruning',
    sourceUrl: 'https://odaah.com/show_case.php?product=p-9864',
  },
  {
    id: 'odaah-hoe',
    title: 'Hoe',
    aliases: ['hoe'],
    description: 'Forged steel farm hoe for weeding tea inter-rows and opening drainage channels.',
    price: 15000,
    category: 'Equipment',
    seller: 'Odaah Marketplace',
    sourceName: 'Odaah Marketplace',
    imageKey: 'pruning',
    sourceUrl: 'https://odaah.com/show_case.php?product=p-8204',
  },
  {
    id: 'fanisi-tea-fertilizer',
    title: 'Fanisi Tea Fertilizer NPK 25:5:5',
    aliases: ['fanisi tea fertilizer'],
    description: 'Tea-specific NPK 25:5:5 compound fertiliser formulated for established tea bushes. Follow agronomist dosage guidance.',
    price: 140000,
    priceLabel: 'UGX 140,000 · 50 kg bag',
    category: 'Inputs',
    seller: 'aAgrimarket Uganda',
    sourceName: 'aAgrimarket Uganda',
    imageKey: 'fertilizer',
    sourceUrl: 'https://aagrimarket.com/products/fanisi-tea-fertilizer/',
  },
  {
    id: 'stihl-tea-pruner',
    title: 'STIHL FT 250 Tea Pruner',
    aliases: ['ft 250'],
    description: 'Motorized tea pruner listed by STIHL East Africa Uganda for maintaining tea bush plucking tables.',
    price: 0,
    priceLabel: 'Request current Uganda quote',
    category: 'Equipment',
    seller: 'STIHL East Africa',
    sourceName: 'STIHL East Africa',
    imageKey: 'pruning',
    sourceUrl: 'https://stihlea.co.ug/product-category/sowing-cutting/tea-pruner/',
  },
  {
    id: 'ntamu-tea-plucker',
    title: 'Tea Plucking Machine / Estate Harvester',
    aliases: ['estate harvester'],
    description: 'Tea harvesting machinery sourced for East African tea estates. Confirm specs, inspection, and landed Uganda cost.',
    price: 0,
    priceLabel: 'Request sourcing quote',
    category: 'Equipment',
    seller: 'Ntamu Estate Machinery',
    sourceName: 'Ntamu Estate Machinery',
    imageKey: 'plucker',
    sourceUrl: 'https://ntamu.com/catalogue/machinery/estate-harvesters',
  },
];

const BLOCKED_IMG_PATTERNS = [
  'clogo',
  'logo',
  'whatsup',
  'whatsapp',
  'phoneicon',
  'favicon',
  'avatar',
  'placeholder',
  'spinner',
  'loading',
  'og.png',
  'twitter',
  '.svg',
];

function isValidProductImgUrl(candidate: string, pageUrl: string): string | null {
  const cleaned = candidate.trim();
  if (!cleaned || cleaned.startsWith('data:')) return null;
  try {
    const resolved = new URL(cleaned, pageUrl).toString();
    if (!/^https:\/\//i.test(resolved)) return null;
    const lower = resolved.toLowerCase();
    if (BLOCKED_IMG_PATTERNS.some((pattern) => lower.includes(pattern))) {
      return null;
    }
    return resolved;
  } catch {
    return null;
  }
}

export function extractProductImageFromHtml(html: string, pageUrl: string): string | null {
  // 1. Check OpenGraph / Twitter meta images (skip generic site logos)
  const metaRegex =
    /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/gi;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = metaRegex.exec(html)) !== null) {
    const raw = metaMatch[1] || metaMatch[2];
    if (raw) {
      const valid = isValidProductImgUrl(raw, pageUrl);
      if (valid) return valid;
    }
  }

  // 2. Check JSON-LD structured data "image"
  const jsonLdRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch: RegExpExecArray | null;
  while ((ldMatch = jsonLdRegex.exec(html)) !== null) {
    const imgMatch = ldMatch[1].match(/"image"\s*:\s*(?:\[\s*)?"([^"]+)"/i);
    if (imgMatch?.[1]) {
      const valid = isValidProductImgUrl(imgMatch[1], pageUrl);
      if (valid) return valid;
    }
  }

  // 3. Scan actual product <img> tags (prioritize uploads/ & wp-post-image product galleries)
  const imgTagRegex = /<img\b([^>]+)>/gi;
  const candidates: { url: string; score: number }[] = [];
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = imgTagRegex.exec(html)) !== null) {
    const attrs = imgMatch[1];
    const srcMatch =
      attrs.match(/(?:data-large_image|data-src|data-lazy-src|src)=["']([^"']+)["']/i);
    if (!srcMatch?.[1]) continue;
    const valid = isValidProductImgUrl(srcMatch[1], pageUrl);
    if (!valid) continue;

    const lowerAttrs = attrs.toLowerCase();
    const lowerUrl = valid.toLowerCase();
    if (lowerAttrs.includes('icon') || lowerAttrs.includes('logo')) continue;

    let score = 0;
    if (lowerUrl.includes('/uploads/')) score += 5;
    if (lowerUrl.includes('wp-content/uploads/')) score += 5;
    if (lowerAttrs.includes('wp-post-image') || lowerAttrs.includes('product')) score += 4;
    if (/\.(jpe?g|png|webp)(\?|$)/i.test(lowerUrl)) score += 2;
    candidates.push({ url: valid, score });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].url;
}

async function fetchProductMeta(url: string): Promise<{ imageUrl: string | null; reachable: boolean }> {
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ChaiQMarketplace/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      return { imageUrl: null, reachable: false };
    }
    const html = (await response.text()).slice(0, 120_000);
    return {
      imageUrl: extractProductImageFromHtml(html, response.url || url),
      reachable: true,
    };
  } catch {
    return { imageUrl: null, reachable: false };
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
      signal: AbortSignal.timeout(8000),
    });
    httpStatus = response.status;
    catalogueReachable = response.ok;
    if (response.ok) catalogueText = normalize(extractCatalogueText(await response.text()));
  } catch (error) {
    console.warn('[marketplace] supplier catalogue fetch failed', error);
  }

  const productMeta = await Promise.all(ITEMS.map((item) => fetchProductMeta(item.sourceUrl)));
  const items = ITEMS.map((item, index) => {
    const isOdaah = item.sourceUrl.includes('odaah.com');
    const livePrice = isOdaah && catalogueText ? findLivePrice(catalogueText, item.aliases) : null;
    const meta = productMeta[index];
    const itemReachable = isOdaah ? catalogueReachable || meta.reachable : meta.reachable;
    const foundInLivePage = Boolean(livePrice) || (!isOdaah && meta.reachable);
    const currentPrice = livePrice?.amount ?? item.price;

    return {
      id: item.id,
      title: item.title,
      description: item.description,
      price: currentPrice,
      priceLabel: livePrice?.label || item.priceLabel || `UGX ${item.price.toLocaleString()}`,
      currency: 'UGX',
      category: item.category,
      seller: item.seller,
      district: 'Uganda',
      sourceUrl: item.sourceUrl,
      imageUrl: meta.imageUrl,
      imageKey: item.imageKey,
      sourceName: item.sourceName,
      sourceReachable: itemReachable,
      foundInLiveCatalogue: foundInLivePage,
      livePriceFound: Boolean(livePrice),
      listingType: 'external',
      priceNote: livePrice
        ? 'Price verified from the supplier catalogue during this refresh. Confirm stock and delivery directly before paying.'
        : 'Indexed Uganda supplier listing. Confirm current stock, specs, and delivery directly with the supplier.',
      checkedAt,
    };
  });

  return res.status(200).json({
    items,
    count: items.length,
    checkedAt,
    refreshMinutes: 15,
    sources: [{ name: 'Odaah Marketplace', url: CATALOGUE_URL, reachable: catalogueReachable, httpStatus }],
    note: 'Supplier listings and photos are pulled from public Ugandan agricultural supplier catalogues. ChaiQ does not hold stock.',
  });
}
