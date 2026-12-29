import { CropFarmModule } from './CropFarmModule.js';

/** Farm automatique : patates (`minecraft:potatoes`, mûr à `growth = 7`). */
export class AutoPotatoModule extends CropFarmModule {
  constructor() {
    super('potato', ['potatoes'], 'patates');
  }
}
