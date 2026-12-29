import { CropFarmModule } from './CropFarmModule.js';

/** Farm automatique : blé (`minecraft:wheat`, mûr à `growth = 7`). */
export class AutoWheatModule extends CropFarmModule {
  constructor() {
    super('wheat', ['wheat'], 'blé');
  }
}
