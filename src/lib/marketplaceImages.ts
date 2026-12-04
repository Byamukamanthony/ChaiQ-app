import teaNpkFertilizerImg from '../assets/images/tea_npk_fertilizer_1796290734824.jpg';
import teaPluckerMachineImg from '../assets/images/tea_plucker_machine_1796290733920.jpg';
import knapsackSprayerImg from '../assets/images/knapsack_sprayer_1796290734117.jpg';
import teaPruningShearsImg from '../assets/images/tea_pruning_shears_1796290735301.jpg';
import teaPluckingBasketImg from '../assets/images/tea_plucking_basket_1796290734730.jpg';
import ugandaTeaLeavesImg from '../assets/images/uganda_tea_leaves_1796290736144.jpg';

export type MarketplaceImageKey =
  | 'fertilizer'
  | 'plucker'
  | 'sprayer'
  | 'pruning'
  | 'basket'
  | 'leaves';

export const MARKETPLACE_FALLBACK_IMAGES: Record<MarketplaceImageKey, string> = {
  fertilizer: teaNpkFertilizerImg,
  plucker: teaPluckerMachineImg,
  sprayer: knapsackSprayerImg,
  pruning: teaPruningShearsImg,
  basket: teaPluckingBasketImg,
  leaves: ugandaTeaLeavesImg,
};

export function inferMarketplaceImage(
  title: string = '',
  category: string = '',
  imageKey?: string
): string {
  if (imageKey && imageKey in MARKETPLACE_FALLBACK_IMAGES) {
    return MARKETPLACE_FALLBACK_IMAGES[imageKey as MarketplaceImageKey];
  }
  const text = `${title} ${category}`.toLowerCase();
  if (text.includes('plucker') || text.includes('harvester') || text.includes('machine')) {
    return teaPluckerMachineImg;
  }
  if (
    text.includes('spray') ||
    text.includes('fungicide') ||
    text.includes('copper') ||
    text.includes('herbicide') ||
    text.includes('pesticide') ||
    text.includes('mask')
  ) {
    return knapsackSprayerImg;
  }
  if (
    text.includes('prune') ||
    text.includes('pruning') ||
    text.includes('shear') ||
    text.includes('knife') ||
    text.includes('secateur') ||
    text.includes('saw') ||
    text.includes('sickle') ||
    text.includes('panga') ||
    text.includes('fork') ||
    text.includes('hoe')
  ) {
    return teaPruningShearsImg;
  }
  if (text.includes('basket') || text.includes('tarp') || text.includes('bag') || text.includes('scale')) {
    return teaPluckingBasketImg;
  }
  if (
    text.includes('npk') ||
    text.includes('urea') ||
    text.includes('can ') ||
    text.includes('dap') ||
    text.includes('fertil') ||
    text.includes('foliar') ||
    text.includes('booster') ||
    text.includes('compost') ||
    text.includes('lime') ||
    text.includes('sulphate') ||
    text.includes('sulfate')
  ) {
    return teaNpkFertilizerImg;
  }
  if (text.includes('seedling') || text.includes('leaf') || text.includes('leaves') || text.includes('tea') || category === 'Leaves') {
    return ugandaTeaLeavesImg;
  }
  if (category === 'Equipment') {
    return teaPruningShearsImg;
  }
  return ugandaTeaLeavesImg;
}
