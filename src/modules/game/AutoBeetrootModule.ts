import { CropFarmModule } from './CropFarmModule.js';

/** Farm automatique : betteraves (`minecraft:beetroot`, mûr à `growth = 7`). */
export class AutoBeetrootModule extends CropFarmModule {
  constructor() {
    super('beetroot', ['beetroot'], 'betteraves');
  }
}
