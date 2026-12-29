import { CropFarmModule } from './CropFarmModule.js';

/** Farm automatique : patates, carottes, betteraves et blé en même temps (sans les verrues du Nether). */
export class AutoAllCropsModule extends CropFarmModule {
  constructor() {
    super('allcrops', ['potatoes', 'carrots', 'beetroot', 'wheat'], 'toutes les cultures (sauf netherwart)');
  }
}
