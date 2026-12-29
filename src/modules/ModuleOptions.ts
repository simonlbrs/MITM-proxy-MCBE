import type { BotModule } from './BotModule.js';

interface BaseOption {
  id: string;
  label: string;
  hint?: string;
}

export interface SliderOption extends BaseOption {
  type: 'slider';
  min: number;
  max: number;
  step: number;
  /** Texte affiché après la valeur. */
  unit: string;
  /** Texte affiché à la place de zéro. */
  zeroLabel?: string;
}

export interface ToggleOption extends BaseOption {
  type: 'toggle';
}

/** Réglage propre à un module, affiché tel quel dans l'interface. */
export type ModuleOption = SliderOption | ToggleOption;
export type ModuleOptionValues = Record<string, number | boolean>;

/** Module qui déclare ses propres réglages, en plus de ceux de sa catégorie. */
export interface CustomizableModule {
  readonly customOptions: readonly ModuleOption[];
  getCustomOptions(): ModuleOptionValues;
  /** Reçoit une valeur valide pour chaque réglage déclaré. */
  configureCustomOptions(values: ModuleOptionValues): void;
}

export function isCustomizable(module: BotModule): module is BotModule & CustomizableModule {
  return 'customOptions' in module;
}
