import { isCountryCode, profileCountryCode } from '../../../../packages/eligibility/src/countries.ts';
import { graduateOverlap } from '../../../../packages/eligibility/src/vocab.ts';

// The preview and Discover must match the same open records. Profile fields
// stay on this device. ?suggested=1 signals a *mode*, never a public profile.
export type PreferenceChoices = {
  types: string[];
  discipline?: string;
  level?: string;
  state_of_origin?: string;
  citizenship: string[];
};
type SuggestionRecord = {
  type: string;
  disciplines: readonly string[];
  levels: readonly string[];
  eligible_states: readonly string[];
  eligible_nationalities: readonly string[];
};

export function readLocalObject(key: string): Record<string, unknown> {
  const value = JSON.parse(localStorage.getItem(key) ?? '{}');
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function readSuggestions(): PreferenceChoices {
  const strings = (v: unknown) => Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
  const field = (v: unknown) => typeof v === 'string' ? v : undefined;
  try {
    const profile = readLocalObject('gb.profile');
    const discovery = readLocalObject('gb.discovery');
    return {
      types: strings(discovery.types),
      discipline: field(discovery.discipline),
      level: field(profile.level),
      state_of_origin: field(profile.state_of_origin),
      // Keep unresolved entries visible for correction in Preferences.
      citizenship: strings(profile.citizenship).map(value => profileCountryCode(value) ?? value),
    };
  } catch {
    return { types: [], citizenship: [] };
  }
}

export function matchesSuggestion(doc: SuggestionRecord, selected: PreferenceChoices): boolean {
  const { level, citizenship } = selected;
  return (!selected.types.length || selected.types.includes(doc.type)) &&
    (!selected.discipline || !doc.disciplines.length || doc.disciplines.includes('general') || doc.disciplines.includes(selected.discipline)) &&
    (!level || !doc.levels.length || doc.levels.includes('any') ||
      doc.levels.some(code => code === level || graduateOverlap(code, level))) &&
    (!selected.state_of_origin || !doc.eligible_states.length || doc.eligible_states.includes(selected.state_of_origin)) &&
    (!citizenship.length || !doc.eligible_nationalities.length || !doc.eligible_nationalities.every(isCountryCode) ||
      citizenship.some(code => !isCountryCode(code) || doc.eligible_nationalities.includes(code)));
}
