import { CropFarmModule } from './CropFarmModule.js';

/** Farm automatique : verrues du Nether (`minecraft:nether_wart`, mûr à `age = 3`). */
export class AutoNetherWartModule extends CropFarmModule {
  constructor() {
    super('netherwart', ['nether_wart'], 'netherwart');
  }
}
