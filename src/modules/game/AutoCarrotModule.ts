import { CropFarmModule } from './CropFarmModule.js';

/** Farm automatique : carottes (`minecraft:carrots`, mûr à `growth = 7`). */
export class AutoCarrotModule extends CropFarmModule {
  constructor() {
    super('carrot', ['carrots'], 'carottes');
  }
}
